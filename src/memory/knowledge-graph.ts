import { getSupabase } from "./supabase.js";
import { reasoningChat } from "../llm/claude.js";
import { logger } from "../utils/logger.js";

// ─── Types ──────────────────────────────────────────────────────────

export interface KGEntity {
    id?: number;
    chat_id: number;
    name: string;
    entity_type: string;
    properties: Record<string, unknown>;
}

export interface KGRelation {
    id?: number;
    chat_id: number;
    from_entity_id: number;
    relation: string;
    to_entity_id: number;
    properties: Record<string, unknown>;
}

interface ExtractedTriple {
    from: string;
    fromType: string;
    relation: string;
    to: string;
    toType: string;
}

// ─── Extraction prompt ──────────────────────────────────────────────

const KG_EXTRACTION_PROMPT = `You are a knowledge graph extraction system. Extract entity-relationship triples from the conversation.

Rules:
- Extract entities (people, projects, tools, concepts, places, companies) and their relationships.
- Each triple: FROM_ENTITY (TYPE) -[RELATION]-> TO_ENTITY (TYPE)
- Entity types: person, project, tool, concept, place, company, other
- Only extract MEANINGFUL relationships, not trivial ones.
- If no meaningful triples exist, respond with NONE.

Format your response EXACTLY as (one per line):
FROM_ENTITY|FROM_TYPE|RELATION|TO_ENTITY|TO_TYPE

Example:
John|person|works_at|Google|company
React|tool|used_in|Dashboard Project|project

Or if none:
NONE`;

// ─── KnowledgeGraph class ───────────────────────────────────────────

export class KnowledgeGraph {
    /** Add or update an entity, returns its ID */
    async addEntity(
        chatId: number,
        name: string,
        entityType: string,
        properties: Record<string, unknown> = {}
    ): Promise<number | null> {
        const normalized = name.trim().toLowerCase();

        const { data, error } = await getSupabase()
            .from("kg_entities")
            .upsert(
                {
                    chat_id: chatId,
                    name: normalized,
                    entity_type: entityType,
                    properties,
                    updated_at: new Date().toISOString(),
                },
                { onConflict: "chat_id,name" }
            )
            .select("id")
            .single();

        if (error) {
            logger.error("KG: Failed to upsert entity", { error: error.message, name });
            return null;
        }

        return data?.id ?? null;
    }

    /** Add a relationship between two entities */
    async addRelation(
        chatId: number,
        fromEntityId: number,
        relation: string,
        toEntityId: number,
        properties: Record<string, unknown> = {}
    ): Promise<void> {
        const { error } = await getSupabase()
            .from("kg_relations")
            .upsert(
                {
                    chat_id: chatId,
                    from_entity_id: fromEntityId,
                    relation: relation.toLowerCase(),
                    to_entity_id: toEntityId,
                    properties,
                },
                { onConflict: "chat_id,from_entity_id,relation,to_entity_id" }
            );

        if (error) {
            logger.error("KG: Failed to upsert relation", { error: error.message });
        }
    }

    /** Query all relationships for an entity (by name) */
    async query(
        chatId: number,
        entityName: string
    ): Promise<{ entity: string; relations: { relation: string; target: string; targetType: string }[] }> {
        const normalized = entityName.trim().toLowerCase();

        // Get the entity
        const { data: entity } = await getSupabase()
            .from("kg_entities")
            .select("id, name, entity_type")
            .eq("chat_id", chatId)
            .eq("name", normalized)
            .single();

        if (!entity) {
            return { entity: normalized, relations: [] };
        }

        // Get outgoing relations
        const { data: outgoing } = await getSupabase()
            .from("kg_relations")
            .select("relation, to_entity_id")
            .eq("chat_id", chatId)
            .eq("from_entity_id", entity.id);

        // Get incoming relations
        const { data: incoming } = await getSupabase()
            .from("kg_relations")
            .select("relation, from_entity_id")
            .eq("chat_id", chatId)
            .eq("to_entity_id", entity.id);

        const relations: { relation: string; target: string; targetType: string }[] = [];

        // Resolve outgoing targets
        for (const rel of outgoing ?? []) {
            const { data: target } = await getSupabase()
                .from("kg_entities")
                .select("name, entity_type")
                .eq("id", rel.to_entity_id)
                .single();
            if (target) {
                relations.push({
                    relation: rel.relation,
                    target: target.name,
                    targetType: target.entity_type,
                });
            }
        }

        // Resolve incoming sources
        for (const rel of incoming ?? []) {
            const { data: source } = await getSupabase()
                .from("kg_entities")
                .select("name, entity_type")
                .eq("id", rel.from_entity_id)
                .single();
            if (source) {
                relations.push({
                    relation: `←${rel.relation}`,
                    target: source.name,
                    targetType: source.entity_type,
                });
            }
        }

        return { entity: normalized, relations };
    }

    /** BFS traversal from a start entity up to N hops */
    async traverseFrom(
        chatId: number,
        startEntity: string,
        maxDepth: number = 2
    ): Promise<string[]> {
        const normalized = startEntity.trim().toLowerCase();
        const visited = new Set<string>();
        const queue: { name: string; depth: number }[] = [{ name: normalized, depth: 0 }];
        const paths: string[] = [];

        while (queue.length > 0) {
            const current = queue.shift()!;
            if (visited.has(current.name)) continue;
            visited.add(current.name);

            if (current.depth >= maxDepth) continue;

            const result = await this.query(chatId, current.name);
            for (const rel of result.relations) {
                const path = `${current.name} -[${rel.relation}]-> ${rel.target} (${rel.targetType})`;
                paths.push(path);
                if (!visited.has(rel.target)) {
                    queue.push({ name: rel.target, depth: current.depth + 1 });
                }
            }
        }

        return paths;
    }

    /** Get formatted graph context for injection into the system prompt */
    async getGraphContext(chatId: number): Promise<string> {
        const { data: entities } = await getSupabase()
            .from("kg_entities")
            .select("id, name, entity_type")
            .eq("chat_id", chatId)
            .order("updated_at", { ascending: false })
            .limit(50);

        if (!entities || entities.length === 0) return "";

        const { data: relations } = await getSupabase()
            .from("kg_relations")
            .select("from_entity_id, relation, to_entity_id")
            .eq("chat_id", chatId)
            .limit(100);

        if (!relations || relations.length === 0) {
            const entityList = entities.map((e) => `- ${e.name} (${e.entity_type})`).join("\n");
            return `## Knowledge Graph\n**Entities:**\n${entityList}`;
        }

        // Build entity map
        const entityMap = new Map(entities.map((e) => [e.id, e]));
        const triples = relations
            .map((r) => {
                const from = entityMap.get(r.from_entity_id);
                const to = entityMap.get(r.to_entity_id);
                if (from && to) {
                    return `- ${from.name} (${from.entity_type}) —[${r.relation}]→ ${to.name} (${to.entity_type})`;
                }
                return null;
            })
            .filter(Boolean);

        return `## Knowledge Graph\n${triples.join("\n")}`;
    }

    /** Extract entities and relationships from a conversation turn */
    async extractAndStore(
        chatId: number,
        userMessage: string,
        assistantResponse: string
    ): Promise<void> {
        try {
            const response = await reasoningChat({
                systemPrompt: KG_EXTRACTION_PROMPT,
                messages: [
                    {
                        role: "user",
                        content: `User: "${userMessage}"\nAssistant: "${assistantResponse}"\n\nExtract triples:`,
                    },
                ],
                chatId,
            });

            const text = response.trim();
            if (text === "NONE" || text.includes("NONE")) return;

            const triples = this.parseTriples(text);
            if (triples.length === 0) return;

            for (const triple of triples) {
                const fromId = await this.addEntity(chatId, triple.from, triple.fromType);
                const toId = await this.addEntity(chatId, triple.to, triple.toType);

                if (fromId && toId) {
                    await this.addRelation(chatId, fromId, triple.relation, toId);
                }
            }

            logger.debug("KG: Extracted triples", { count: triples.length });
        } catch (err) {
            logger.error("KG: Extraction failed", {
                error: err instanceof Error ? err.message : String(err),
            });
        }
    }

    /** Parse LLM output into triples */
    private parseTriples(text: string): ExtractedTriple[] {
        const triples: ExtractedTriple[] = [];
        const lines = text.split("\n").filter((l) => l.trim() && l.includes("|"));

        for (const line of lines) {
            const parts = line.split("|").map((p) => p.trim());
            if (parts.length >= 5) {
                triples.push({
                    from: parts[0],
                    fromType: parts[1],
                    relation: parts[2],
                    to: parts[3],
                    toType: parts[4],
                });
            }
        }

        return triples;
    }
}

/** Singleton instance */
export const knowledgeGraph = new KnowledgeGraph();
