import { Bot } from "grammy";
import { config } from "./config.js";
import { setTaskTriggerHandler } from "./tools/scheduler.js";
import { logger } from "./utils/logger.js";
import { runAgentLoop, clearConversation, getConversation, setConversation } from "./agent/loop.js";
import { runMeshWorkflow } from "./agent/mesh.js";
import {
    isOnboarding,
    startOnboarding,
    processOnboardingAnswer,
    cancelOnboarding,
} from "./agent/onboarding.js";
import { convertOggToWav } from "./utils/audio.js";
import { transcribeAudio } from "./llm/voice.js";
import { compactConversation } from "./memory/context-pruner.js";
import {
    extractFromImage,
    extractFromDocument,
    storeMultimodalMemory,
} from "./memory/multimodal.js";
import {
    isValidThinkingLevel,
    setThinkingLevel,
    getThinkingStatusMessage,
} from "./llm/thinking.js";
import type { ToolRegistry } from "./tools/registry.js";

/** Helper to periodically send typing status while a promise is pending */
async function withTyping<T>(ctx: any, promise: Promise<T>): Promise<T> {
    const interval = setInterval(async () => {
        try {
            await ctx.replyWithChatAction("typing");
        } catch (err) {
            // Ignore if chat action fails
        }
    }, 5000);

    try {
        await ctx.replyWithChatAction("typing");
        return await promise;
    } finally {
        clearInterval(interval);
    }
}

export function createBot(toolRegistry: ToolRegistry): Bot {
    const bot = new Bot(config.TELEGRAM_BOT_TOKEN);

    // ─── Wire up scheduler → Telegram ────────────────────────────────
    setTaskTriggerHandler(async (chatId: number, message: string) => {
        try {
            const chunks = splitMessage(message, 4000);
            for (const chunk of chunks) {
                await bot.api.sendMessage(chatId, chunk);
            }
        } catch (err) {
            logger.error("Scheduler: failed to send message", {
                chatId,
                error: err instanceof Error ? err.message : String(err),
            });
        }
    });

    // ─── Security middleware: user ID whitelist ───────────────────────
    bot.use(async (ctx, next) => {
        const userId = ctx.from?.id;

        if (!userId || !config.ALLOWED_USER_IDS.has(userId)) {
            // Silently ignore unauthorized users — no response, no log of message content
            logger.debug("Ignored message from unauthorized user", { userId });
            return;
        }

        await next();
    });

    // ─── /start command ──────────────────────────────────────────────
    bot.command("start", async (ctx) => {
        await ctx.reply(
            "🪐 *Skala Claw online.*\n\n" +
            "I'm your personal AI assistant. Ask me anything, or use:\n" +
            "• /onboard — teach me about you\n" +
            "• /think — control reasoning depth (off/low/medium/high)\n" +
            "• /mesh <goal> — plan and execute a multi-step workflow\n" +
            "• /compact — compress conversation history\n" +
            "• /clear — reset conversation history\n" +
            "• /ping — check if I'm alive",
            { parse_mode: "Markdown" }
        );
    });

    // ─── /mesh command ──────────────────────────────────────────────
    bot.command("mesh", async (ctx) => {
        const text = ctx.message?.text || "";
        const goal = text.split(" ").slice(1).join(" ");
        if (!goal) {
            return ctx.reply("⚠️ Please provide a goal: `/mesh create a new website for my law firm`", { parse_mode: "Markdown" });
        }

        const chatId = ctx.chat.id;
        runMeshWorkflow(ctx, goal, chatId, toolRegistry).catch(err => {
            logger.error("Mesh workflow failed", { error: err.message });
            ctx.reply(`❌ Mesh workflow failed: ${err.message}`);
        });
    });

    // ─── /onboard command ────────────────────────────────────────────
    bot.command("onboard", async (ctx) => {
        const chatId = ctx.chat.id;
        const intro = startOnboarding(chatId);
        await ctx.reply(intro, { parse_mode: "Markdown" });
    });

    // ─── /clear command ──────────────────────────────────────────────
    bot.command("clear", async (ctx) => {
        const chatId = ctx.chat.id;
        clearConversation(chatId);
        cancelOnboarding(chatId);
        await ctx.reply("🧹 Conversation cleared. Fresh start!");
    });

    // ─── /ping command ───────────────────────────────────────────────
    bot.command("ping", async (ctx) => {
        await ctx.reply("🏓 Pong! I'm alive.");
    });

    // ─── /compact command ────────────────────────────────────────
    bot.command("compact", async (ctx) => {
        const chatId = ctx.chat.id;
        await ctx.replyWithChatAction("typing");

        try {
            const history = getConversation(chatId);
            if (history.length <= 2) {
                await ctx.reply("📦 Nothing to compact — conversation is already short.");
                return;
            }
            const { messages, summary } = await withTyping(ctx, compactConversation(history, chatId));
            setConversation(chatId, messages);

            await ctx.reply(
                `📦 *Conversation compacted!*\n\n` +
                `Compressed earlier messages into a summary.\n\n` +
                `*Summary:*\n${summary.slice(0, 500)}`,
                { parse_mode: "Markdown" }
            ).catch(() => ctx.reply(`📦 Compacted conversation history.`));
        } catch (err) {
            logger.error("Compact command failed", {
                error: err instanceof Error ? err.message : String(err),
            });
            await ctx.reply("⚠️ Failed to compact conversation. Please try again.");
        }
    });

    // ─── /think command ──────────────────────────────────────────────
    bot.command("think", async (ctx) => {
        const chatId = ctx.chat.id;
        const arg = ctx.match?.trim().toLowerCase() ?? "";

        if (!arg) {
            const status = getThinkingStatusMessage(chatId);
            await ctx.reply(status, { parse_mode: "Markdown" }).catch(() =>
                ctx.reply(status)
            );
            return;
        }

        if (!isValidThinkingLevel(arg)) {
            await ctx.reply(
                "❌ Invalid level. Use: `/think off`, `/think low`, `/think medium`, or `/think high`",
                { parse_mode: "Markdown" }
            );
            return;
        }

        setThinkingLevel(chatId, arg);
        const status = getThinkingStatusMessage(chatId);
        await ctx.reply(status, { parse_mode: "Markdown" }).catch(() =>
            ctx.reply(status)
        );
    });

    // ─── /admin command ──────────────────────────────────────────────
    bot.command("admin", async (ctx) => {
        const userId = ctx.from?.id;
        const ownerId = Array.from(config.ALLOWED_USER_IDS)[0]; // Assume first allowed user is owner

        if (userId !== ownerId) {
            return ctx.reply("❌ This is an admin-only command.");
        }

        const stats = {
            chat_id: ctx.chat.id,
            chat_type: ctx.chat.type,
            user_id: userId,
            memory_keys: Array.from(getConversation(ctx.chat.id)).length,
        };

        await ctx.reply(`👑 *Admin Console*\n\n\`\`\`json\n${JSON.stringify(stats, null, 2)}\n\`\`\``, { parse_mode: "Markdown" });
    });

    // ─── Text message handler ────────────────────────────────────────
    bot.on("message:text", async (ctx) => {
        let userMessage = ctx.message.text;
        const chatId = ctx.chat.id;

        // Telegram forum topics: surface the thread name in agent context so the
        // bot understands which topic it's replying in (mirrors openclaw 2026.4.12).
        const threadId = ctx.message.message_thread_id;
        if (threadId) {
            // Try to learn the topic name from service message metadata
            const topicName =
                (ctx.message.reply_to_message as any)?.forum_topic_created?.name ??
                null;
            const topicLabel = topicName ? `topic: "${topicName}"` : `topic #${threadId}`;
            userMessage = `[Telegram forum ${topicLabel}]\n${userMessage}`;
            logger.debug("Forum topic detected", { chatId, threadId, topicName });
        }

        // Check if user is in onboarding flow
        if (isOnboarding(chatId)) {
            try {
                const response = await processOnboardingAnswer(chatId, userMessage);
                if (response) {
                    await ctx.reply(response, { parse_mode: "Markdown" }).catch(() =>
                        ctx.reply(response)
                    );
                }
            } catch (err) {
                logger.error("Onboarding error", {
                    error: err instanceof Error ? err.message : String(err),
                });
                await ctx.reply("⚠️ Something went wrong. Let's continue — please answer again.");
            }
            return;
        }

        logger.info("Received message", {
            chatId,
            userId: ctx.from.id,
            chatType: ctx.chat.type,
            length: userMessage.length,
        });

        // Group check: respond only if mentioned or if it's a private chat
        if (ctx.chat.type !== "private") {
            const botInfo = await ctx.api.getMe();
            const mention = `@${botInfo.username}`;
            if (!userMessage.includes(mention)) {
                return; // Not mentioned in group, ignore
            }
            logger.debug("Bot mentioned in group, responding...");
        }

        // Show "typing" indicator while processing
        try {
            const response = await withTyping(ctx, runAgentLoop(chatId, userMessage, toolRegistry));

            // Telegram has a 4096 char limit per message — split if needed
            if (response.length <= 4096) {
                await ctx.reply(response, { parse_mode: "Markdown" }).catch(() =>
                    // Fallback without markdown if parsing fails
                    ctx.reply(response)
                );
            } else {
                // Split into chunks
                const chunks = splitMessage(response, 4096);
                for (const chunk of chunks) {
                    await ctx.reply(chunk, { parse_mode: "Markdown" }).catch(() =>
                        ctx.reply(chunk)
                    );
                }
            }
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            logger.error("Agent loop error", { error: message, chatId });

            await ctx.reply(
                "⚠️ Something went wrong processing your message. Please try again."
            );
        }
    });

    // ─── Voice message handler ────────────────────────────────────────
    bot.on("message:voice", async (ctx) => {
        const chatId = ctx.chat.id;
        const voice = ctx.message.voice;

        logger.info("Received voice message", {
            chatId,
            userId: ctx.from.id,
            duration: voice.duration,
            fileSize: voice.file_size,
        });

        // Show "typing" indicator
        await ctx.replyWithChatAction("typing");

        try {
            // 1. Download the voice file from Telegram
            const file = await ctx.api.getFile(voice.file_id);
            const fileUrl = `https://api.telegram.org/file/bot${config.TELEGRAM_BOT_TOKEN}/${file.file_path}`;

            logger.debug("Downloading voice file", { fileUrl: file.file_path });

            const fileResponse = await fetch(fileUrl);
            if (!fileResponse.ok) {
                throw new Error(`Failed to download voice file: ${fileResponse.status}`);
            }
            const oggBuffer = Buffer.from(await fileResponse.arrayBuffer());

            // 2. Convert OGG → WAV
            const wavBuffer = await convertOggToWav(oggBuffer);

            // 3. Transcribe with voice model
            const transcript = await transcribeAudio(wavBuffer);

            if (!transcript) {
                await ctx.reply("🎤 I couldn't understand the voice message. Could you try again?");
                return;
            }

            // 4. Echo back the transcription
            await ctx.reply(
                `🎤 *I heard:*\n"${transcript}"`,
                { parse_mode: "Markdown" }
            ).catch(() => ctx.reply(`🎤 I heard:\n"${transcript}"`));

            // 5. Process through agent loop
            const response = await withTyping(ctx, runAgentLoop(chatId, transcript, toolRegistry));

            // Send the agent's reply
            if (response.length <= 4096) {
                await ctx.reply(response, { parse_mode: "Markdown" }).catch(() =>
                    ctx.reply(response)
                );
            } else {
                const chunks = splitMessage(response, 4096);
                for (const chunk of chunks) {
                    await ctx.reply(chunk, { parse_mode: "Markdown" }).catch(() =>
                        ctx.reply(chunk)
                    );
                }
            }
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            logger.error("Voice processing error", { error: message, chatId });

            await ctx.reply(
                "⚠️ Something went wrong processing your voice message. Please try again."
            );
        }
    });

    // ─── Photo message handler ────────────────────────────────────
    bot.on("message:photo", async (ctx) => {
        const chatId = ctx.chat.id;
        const photo = ctx.message.photo;
        const caption = ctx.message.caption?.trim();

        logger.info("Received photo", { chatId, hasCaption: !!caption });

        try {
            await withTyping(ctx, (async () => {
                // Download highest-resolution version
                const largest = photo[photo.length - 1];
                const file = await ctx.api.getFile(largest.file_id);
                const fileUrl = `https://api.telegram.org/file/bot${config.TELEGRAM_BOT_TOKEN}/${file.file_path}`;

                const dlResponse = await fetch(fileUrl);
                if (!dlResponse.ok) throw new Error(`Photo download failed: ${dlResponse.status}`);
                const imageBuffer = Buffer.from(await dlResponse.arrayBuffer());

                // Call the vision model directly
                const visionResponse = await extractFromImage(imageBuffer, caption);

                // If vision extraction failed, say so clearly
                if (!visionResponse || visionResponse.startsWith("Image (description unavailable") || visionResponse.startsWith("Image with caption:")) {
                    await ctx.reply("⚠️ I couldn't process this image. The vision model may be unavailable — try again in a moment.");
                    return;
                }

                // Store in memory
                await storeMultimodalMemory({
                    chatId,
                    mediaType: "image",
                    extractedText: visionResponse,
                    originalCaption: caption,
                    mimeType: "image/jpeg",
                });

                // Always route through agent loop — let the reasoning model decide what to do.
                // The vision model has already analysed the image; the reasoning model receives
                // that analysis and infers intent (describe, act on data, trigger a tool, etc.)
                const agentPrompt = caption
                    ? `[User sent an image with message: "${caption}"]\n\nVision analysis of the image:\n${visionResponse}\n\nRespond to the user's message and/or take any appropriate action based on what you see.`
                    : `[User sent an image without text]\n\nVision analysis of the image:\n${visionResponse}\n\nInfer what the user likely wants from the image content and respond helpfully. If the image shows data, a website, a spreadsheet, or something actionable — act on it. If it's informational — describe and comment on it.`;

                const agentResponse = await runAgentLoop(chatId, agentPrompt, toolRegistry);
                await ctx.reply(agentResponse, { parse_mode: "Markdown" }).catch(() => ctx.reply(agentResponse));
            })());
        } catch (err) {
            logger.error("Photo processing error", {
                error: err instanceof Error ? err.message : String(err),
            });
            await ctx.reply("⚠️ Failed to process the photo. Please try again.");
        }
    });

    // ─── Document message handler ─────────────────────────────────
    bot.on("message:document", async (ctx) => {
        const chatId = ctx.chat.id;
        const doc = ctx.message.document;
        const caption = ctx.message.caption;

        logger.info("Received document", {
            chatId,
            fileName: doc.file_name,
            mimeType: doc.mime_type,
            fileSize: doc.file_size,
        });
        await ctx.replyWithChatAction("typing");

        try {
            const file = await ctx.api.getFile(doc.file_id);
            const fileUrl = `https://api.telegram.org/file/bot${config.TELEGRAM_BOT_TOKEN}/${file.file_path}`;

            const response = await fetch(fileUrl);
            if (!response.ok) throw new Error(`Failed to download document: ${response.status}`);
            const docBuffer = Buffer.from(await response.arrayBuffer());

            // Extract content and store
            const extracted = await extractFromDocument(
                docBuffer,
                doc.mime_type ?? "application/octet-stream",
                doc.file_name ?? undefined
            );

            await storeMultimodalMemory({
                chatId,
                mediaType: "document",
                extractedText: extracted,
                originalCaption: caption ?? undefined,
                mimeType: doc.mime_type ?? undefined,
                metadata: { file_name: doc.file_name, file_size: doc.file_size },
            });

            await ctx.reply(
                `📄 *Document saved to memory!*\n\n` +
                `_${doc.file_name ?? "Unknown file"} (${doc.mime_type ?? "unknown type"})_\n\n` +
                `${extracted.slice(0, 300)}`,
                { parse_mode: "Markdown" }
            ).catch(() => ctx.reply(`📄 Document saved: ${doc.file_name ?? "unknown"}`));
        } catch (err) {
            logger.error("Document processing error", {
                error: err instanceof Error ? err.message : String(err),
            });
            await ctx.reply("⚠️ Failed to process the document. Please try again.");
        }
    });

    return bot;
}

/** Split a long message into chunks at line boundaries */
function splitMessage(text: string, maxLength: number): string[] {
    const chunks: string[] = [];
    let remaining = text;

    while (remaining.length > 0) {
        if (remaining.length <= maxLength) {
            chunks.push(remaining);
            break;
        }

        // Find a good split point (prefer line breaks)
        let splitAt = remaining.lastIndexOf("\n", maxLength);
        if (splitAt === -1 || splitAt < maxLength * 0.5) {
            // No good line break found, split at space
            splitAt = remaining.lastIndexOf(" ", maxLength);
        }
        if (splitAt === -1 || splitAt < maxLength * 0.5) {
            // Last resort: hard split
            splitAt = maxLength;
        }

        chunks.push(remaining.slice(0, splitAt));
        remaining = remaining.slice(splitAt).trimStart();
    }

    return chunks;
}
