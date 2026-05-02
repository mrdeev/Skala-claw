import { config } from "../config.js";
import { logger } from "../utils/logger.js";

/**
 * Transcribe audio using the voice model (google/gemma-3n-e4b-it on NVIDIA NIM).
 * Accepts a WAV audio buffer and returns the transcription text.
 */
export async function transcribeAudio(wavBuffer: Buffer): Promise<string> {
    const audioB64 = wavBuffer.toString("base64");

    logger.debug("Calling voice model for transcription", {
        model: config.VOICE_MODEL,
        audioSizeBytes: wavBuffer.length,
    });

    const response = await fetch(config.VOICE_BASE_URL + "/chat/completions", {
        method: "POST",
        headers: {
            "Authorization": `Bearer ${config.VOICE_API_KEY}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            model: config.VOICE_MODEL,
            messages: [
                {
                    role: "user",
                    content: `Transcribe the following audio exactly as spoken. Output ONLY the transcription, nothing else. <audio src="data:audio/wav;base64,${audioB64}" />`,
                },
            ],
            max_tokens: 1024,
            temperature: 0.2,
            top_p: 0.7,
            stream: false,
        }),
    });

    if (!response.ok) {
        const errorText = await response.text();
        logger.error("Voice model API error", {
            status: response.status,
            error: errorText,
        });
        throw new Error(`Voice model API error (${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as {
        choices: Array<{
            message: { content: string };
        }>;
        usage?: {
            prompt_tokens: number;
            completion_tokens: number;
        };
    };

    const transcript = data.choices?.[0]?.message?.content?.trim() ?? "";

    logger.debug("Voice transcription complete", {
        model: config.VOICE_MODEL,
        transcriptLength: transcript.length,
        inputTokens: data.usage?.prompt_tokens,
        outputTokens: data.usage?.completion_tokens,
    });

    return transcript;
}
