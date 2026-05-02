import { logger } from "../utils/logger.js";
import { config } from "../config.js";
import { transcribeAudio } from "../llm/voice.js";
import {
    upsertMemory as pineconeUpsert,
    searchMemories as pineconeSearch,
} from "./pinecone.js";
import { saveMemoryEmbedding } from "./supabase.js";
import { randomUUID } from "crypto";
import OpenAI from "openai";

// ─── Types ──────────────────────────────────────────────────────────

export type MediaType = "image" | "audio" | "document";

export interface MultimodalMemory {
    chatId: number;
    mediaType: MediaType;
    extractedText: string;
    originalCaption?: string;
    mimeType?: string;
    metadata?: Record<string, unknown>;
}

// ─── Vision client (uses dedicated vision-capable model) ────────────

const visionClient = new OpenAI({
    baseURL: config.REASONING_BASE_URL,
    apiKey: config.REASONING_API_KEY,
});

// ─── Extraction functions ───────────────────────────────────────────

/**
 * Extract description/answer from an image using a vision-capable LLM.
 * If a caption/question is provided, answers it directly.
 * Falls back to a generic description if the model doesn't support vision.
 */
export async function extractFromImage(
    imageBuffer: Buffer,
    caption?: string
): Promise<string> {
    try {
        const base64 = imageBuffer.toString("base64");
        const mimeType = "image/jpeg";

        // If the user asked a question via caption, answer it. Otherwise describe.
        const prompt = caption
            ? `The user sent this image with the message: "${caption}"\nRespond helpfully to what they asked or said, using the image as context. Be concise and direct.`
            : "Describe this image in detail. Include any text, objects, people, charts, or notable elements. Be concise but thorough.";

        const response = await visionClient.chat.completions.create({
            model: config.VISION_MODEL,
            max_tokens: 800,
            messages: [
                {
                    role: "user",
                    content: [
                        { type: "text", text: prompt },
                        {
                            type: "image_url",
                            image_url: { url: `data:${mimeType};base64,${base64}` },
                        },
                    ],
                },
            ],
        });

        const description = response.choices[0]?.message?.content ?? "";
        logger.debug("Multimodal: image extracted", { length: description.length });
        return description || (caption ? `Image with caption: "${caption}"` : "Image (description unavailable)");
    } catch (err) {
        logger.error("Multimodal: image extraction failed", {
            error: err instanceof Error ? err.message : String(err),
        });
        return caption ? `Image with caption: "${caption}"` : "Image (description unavailable)";
    }
}

/**
 * Extract text from audio using existing voice transcription.
 */
export async function extractFromAudio(audioBuffer: Buffer): Promise<string> {
    try {
        const transcript = await transcribeAudio(audioBuffer);
        return transcript ? `Audio transcript: ${transcript}` : "Audio (transcription unavailable)";
    } catch (err) {
        logger.error("Multimodal: audio extraction failed", {
            error: err instanceof Error ? err.message : String(err),
        });
        return "Audio (transcription failed)";
    }
}

/**
 * Extract text from a document buffer (text/plain, markdown, etc.).
 * For PDFs and complex formats, we extract what we can as text.
 */
export async function extractFromDocument(
    buffer: Buffer,
    mimeType: string,
    fileName?: string
): Promise<string> {
    try {
        // For text-based formats, directly decode
        if (
            mimeType.startsWith("text/") ||
            mimeType === "application/json" ||
            mimeType === "application/xml" ||
            mimeType === "application/javascript"
        ) {
            const text = buffer.toString("utf-8").slice(0, 5000); // Cap at 5000 chars
            const prefix = fileName ? `Document "${fileName}": ` : "Document: ";
            return `${prefix}${text}`;
        }

        // For other formats, store metadata
        const sizeKb = Math.round(buffer.length / 1024);
        return `Document "${fileName ?? "unknown"}" (${mimeType}, ${sizeKb}KB) — binary format, content not extracted`;
    } catch (err) {
        logger.error("Multimodal: document extraction failed", {
            error: err instanceof Error ? err.message : String(err),
        });
        return `Document "${fileName ?? "unknown"}" (extraction failed)`;
    }
}

// ─── Storage ────────────────────────────────────────────────────────

/**
 * Store a multimodal memory in both Supabase and Pinecone.
 */
export async function storeMultimodalMemory(
    memory: MultimodalMemory
): Promise<void> {
    const { chatId, mediaType, extractedText, metadata = {} } = memory;

    try {
        // 1. Save to Supabase (memory_embeddings table)
        await saveMemoryEmbedding({
            chat_id: chatId,
            content: extractedText,
            summary: `${mediaType}: ${extractedText.slice(0, 200)}`,
            metadata: {
                ...metadata,
                media_type: mediaType,
                mime_type: memory.mimeType,
                original_caption: memory.originalCaption,
            },
        });

        // 2. Save to Pinecone for semantic search
        const id = `mm-${chatId}-${Date.now()}-${randomUUID().slice(0, 6)}`;
        await pineconeUpsert(id, extractedText, {
            chat_id: chatId,
            media_type: mediaType,
            timestamp: new Date().toISOString(),
        });

        logger.info("Multimodal memory stored", { chatId, mediaType });
    } catch (err) {
        logger.error("Multimodal: storage failed", {
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

/**
 * Search multimodal memories for a given query.
 * Leverages Pinecone semantic search with media_type awareness.
 */
export async function recallMultimodal(
    chatId: number,
    query: string,
    limit: number = 3
): Promise<string[]> {
    try {
        const results = await pineconeSearch(query, chatId, limit * 2, limit);
        return results
            .filter((r) => r.content.startsWith("Image:") ||
                r.content.startsWith("Audio") ||
                r.content.startsWith("Document"))
            .map((r) => r.content.slice(0, 300));
    } catch (err) {
        logger.error("Multimodal: recall failed", {
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
}
