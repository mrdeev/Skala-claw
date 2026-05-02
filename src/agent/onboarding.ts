import { logger } from "../utils/logger.js";
import { upsertCoreFact } from "../memory/sqlite.js";
import { upsertMemory } from "../memory/pinecone.js";

/**
 * Onboarding questions for building core memory.
 * Each question maps to a memory category.
 * Kept concise to avoid bloating context.
 */
export const ONBOARDING_QUESTIONS: Array<{
    id: string;
    question: string;
    category: string;
    followUp?: string;
}> = [
        {
            id: "name",
            question: "👋 Let's get to know each other! What's your name?",
            category: "user_info",
        },
        {
            id: "location",
            question: "🌍 Where are you based? (city/country)",
            category: "user_info",
        },
        {
            id: "work",
            question: "💼 What do you do for work? What's your role or profession?",
            category: "user_info",
        },
        {
            id: "projects",
            question: "🚀 What are you currently working on? Any key projects or goals?",
            category: "project",
        },
        {
            id: "interests",
            question: "🎯 What topics or areas interest you most? (tech, business, hobbies, etc.)",
            category: "preference",
        },
        {
            id: "communication",
            question: "💬 How do you prefer I communicate? (e.g., brief and direct, detailed explanations, casual tone)",
            category: "instruction",
        },
        {
            id: "tools",
            question: "🔧 Any tools, languages, or platforms you use frequently that I should know about?",
            category: "preference",
        },
        {
            id: "anything_else",
            question: "🧠 Anything else you'd like me to always remember about you?",
            category: "other",
        },
    ];

/** Track active onboarding sessions */
const activeSessions = new Map<
    number,
    {
        currentIndex: number;
        answers: Map<string, string>;
    }
>();

/** Check if a chat is in an onboarding session */
export function isOnboarding(chatId: number): boolean {
    return activeSessions.has(chatId);
}

/** Start an onboarding session — returns the first question */
export function startOnboarding(chatId: number): string {
    activeSessions.set(chatId, {
        currentIndex: 0,
        answers: new Map(),
    });

    const intro =
        "🪐 *Welcome to Skala Claw onboarding!*\n\n" +
        "I'll ask you a few quick questions to build my memory about you. " +
        "You can skip any question by typing `skip`.\n\n" +
        `Question 1/${ONBOARDING_QUESTIONS.length}:\n` +
        ONBOARDING_QUESTIONS[0].question;

    return intro;
}

/**
 * Process an answer during onboarding.
 * Returns the next question, or null if onboarding is complete.
 */
export async function processOnboardingAnswer(
    chatId: number,
    answer: string
): Promise<string | null> {
    const session = activeSessions.get(chatId);
    if (!session) return null;

    const currentQuestion = ONBOARDING_QUESTIONS[session.currentIndex];
    const isSkip = answer.trim().toLowerCase() === "skip";

    // Save the answer (unless skipped)
    if (!isSkip && currentQuestion) {
        session.answers.set(currentQuestion.id, answer);

        // Save to core memory immediately
        try {
            upsertCoreFact({
                chat_id: chatId,
                category: currentQuestion.category,
                fact: `${currentQuestion.id}: ${answer}`,
            });

            // Also save to Pinecone for semantic recall
            await upsertMemory(
                `onboard-${chatId}-${currentQuestion.id}`,
                `User info — ${currentQuestion.id}: ${answer}`,
                {
                    chat_id: chatId,
                    source: "onboarding",
                    category: currentQuestion.category,
                }
            );
        } catch (err) {
            logger.error("Failed to save onboarding answer", {
                error: err instanceof Error ? err.message : String(err),
            });
        }
    }

    // Move to next question
    session.currentIndex++;

    if (session.currentIndex >= ONBOARDING_QUESTIONS.length) {
        // Onboarding complete!
        const savedCount = session.answers.size;
        activeSessions.delete(chatId);

        return (
            "✅ *Onboarding complete!*\n\n" +
            `I've saved ${savedCount} fact${savedCount !== 1 ? "s" : ""} to my memory. ` +
            "I'll use this information to personalize our conversations.\n\n" +
            "You can tell me new things at any time — I'll remember them automatically. " +
            "Run /onboard again anytime to update your info."
        );
    }

    // Return next question
    const nextQuestion = ONBOARDING_QUESTIONS[session.currentIndex];
    const progress = `Question ${session.currentIndex + 1}/${ONBOARDING_QUESTIONS.length}:`;
    return `${progress}\n${nextQuestion.question}`;
}

/** Cancel an active onboarding session */
export function cancelOnboarding(chatId: number): void {
    activeSessions.delete(chatId);
}
