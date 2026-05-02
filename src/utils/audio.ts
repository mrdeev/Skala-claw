import { execFile } from "child_process";
import { writeFile, readFile, unlink } from "fs/promises";
import { join } from "path";
import { randomUUID } from "crypto";
import { logger } from "./logger.js";

/**
 * Convert OGG/OPUS audio (Telegram voice format) to WAV using ffmpeg.
 * Returns a Buffer containing WAV audio data.
 */
export async function convertOggToWav(oggBuffer: Buffer): Promise<Buffer> {
    const id = randomUUID().slice(0, 8);
    const tmpOgg = join("/tmp", `skala-claw-${id}.ogg`);
    const tmpWav = join("/tmp", `skala-claw-${id}.wav`);

    try {
        // Write OGG to temp file
        await writeFile(tmpOgg, oggBuffer);

        // Convert with ffmpeg
        await new Promise<void>((resolve, reject) => {
            execFile(
                "ffmpeg",
                [
                    "-y",           // Overwrite output
                    "-i", tmpOgg,   // Input file
                    "-ar", "16000", // 16kHz sample rate (good for speech)
                    "-ac", "1",     // Mono
                    "-f", "wav",    // Output format
                    tmpWav,
                ],
                { timeout: 30_000 },
                (err, _stdout, stderr) => {
                    if (err) {
                        logger.error("ffmpeg conversion failed", { error: stderr });
                        reject(new Error(`ffmpeg failed: ${err.message}`));
                    } else {
                        resolve();
                    }
                }
            );
        });

        // Read the WAV file
        const wavBuffer = await readFile(tmpWav);
        logger.debug("Audio converted OGG → WAV", {
            oggSize: oggBuffer.length,
            wavSize: wavBuffer.length,
        });

        return wavBuffer;
    } finally {
        // Clean up temp files
        await unlink(tmpOgg).catch(() => { });
        await unlink(tmpWav).catch(() => { });
    }
}
