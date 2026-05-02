import { reasoningChat } from "../llm/claude.js";
import { logger } from "../utils/logger.js";

interface ExtractedFact {
    category: string;
    fact: string;
}

const EXTRACTION_PROMPT = `You are a fact extraction system. Your job is to extract KEY FACTS about the user from the conversation below.

Rules:
- Only extract facts that are PERSONAL, IMPORTANT, or would be useful to remember long-term
- Examples: name, location, job, preferences, projects, important dates, relationships, goals
- Do NOT extract trivial facts like "user said hi" or "user asked a question"
- Do NOT extract information about the assistant itself
- If there are no important facts, respond with NONE
- Categorize each fact (user_info, preference, project, relationship, goal, instruction, other)

Format your response EXACTLY as:
CATEGORY: fact text
CATEGORY: fact text

Or if no facts:
NONE`;

/**
 * Extract core facts from a user message and assistant response.
 * Uses the reasoning model to identify important information.
 */
export async function extractCoreFacts(
    userMessage: string,
    assistantResponse: string,
    existingFacts: string[],
    chatId: number
): Promise<ExtractedFact[]> {
    try {
        const existingContext =
            existingFacts.length > 0
                ? `\n\nAlready known facts (do NOT repeat these):\n${existingFacts.map((f) => `- ${f}`).join("\n")}`
                : "";

        const response = await reasoningChat({
            systemPrompt: EXTRACTION_PROMPT,
            messages: [
                {
                    role: "user",
                    content: `User message: "${userMessage}"\n\nAssistant response: "${assistantResponse}"${existingContext}\n\nExtract any new key facts:`,
                },
            ],
            chatId,
        });

        // Parse response
        const text = response.trim();
        if (text === "NONE" || text.includes("NONE")) {
            return [];
        }

        const facts: ExtractedFact[] = [];
        const lines = text.split("\n").filter((l) => l.trim());

        for (const line of lines) {
            // Match patterns like "CATEGORY: fact" or "category: fact"
            const match = line.match(
                /^(user_info|preference|project|relationship|goal|instruction|other)\s*:\s*(.+)/i
            );
            if (match) {
                facts.push({
                    category: match[1].toLowerCase(),
                    fact: match[2].trim(),
                });
            }
        }

        logger.debug("Extracted core facts", { count: facts.length, facts });
        return facts;
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.error("Core fact extraction failed", { error: message });
        return [];
    }
}
