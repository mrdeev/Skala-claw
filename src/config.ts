import "dotenv/config";

export interface Config {
    TELEGRAM_BOT_TOKEN: string;

    // Tool-calling "muscles" model
    LLM_API_KEY: string;
    LLM_BASE_URL: string;
    LLM_MODEL: string;

    // Reasoning "brain" model (falls back to LLM_* values)
    REASONING_API_KEY: string;
    REASONING_BASE_URL: string;
    REASONING_MODEL: string;

    // Voice transcription model
    VOICE_API_KEY: string;
    VOICE_BASE_URL: string;
    VOICE_MODEL: string;

    // Vision model (image understanding)
    VISION_MODEL: string;

    // Supabase (memory system)
    SUPABASE_URL: string;
    SUPABASE_ANON_KEY: string;

    // GitHub
    GITHUB_TOKEN: string;

    // Vercel
    VERCEL_TOKEN: string;

    // 🇩🇰 Operations Manager
    FIRECRAWL_API_KEY: string;
    GOOGLE_SHEETS_ID: string;
    GOOGLE_SERVICE_ACCOUNT_JSON: string;
    GMAIL_EMAIL: string;
    GMAIL_APP_PASSWORD: string;
    APIFY_API_TOKEN: string;

    // Failover
    FAILOVER_MODELS: string;
    LLM_TIMEOUT_MS: number;

    // Ollama (local LLM)
    OLLAMA_ENABLED: boolean;
    OLLAMA_BASE_URL: string;
    OLLAMA_MODEL: string;
    OLLAMA_REASONING_MODEL: string;

    ALLOWED_USER_IDS: Set<number>;
    MAX_AGENT_ITERATIONS: number;
    LOG_LEVEL: "debug" | "info" | "warn" | "error";
}

function requireEnv(key: string): string {
    const value = process.env[key];
    if (!value) {
        console.error(`❌ Missing required environment variable: ${key}`);
        console.error(`   Copy .env.example to .env and fill in your values.`);
        process.exit(1);
    }
    return value;
}

function parseUserIds(raw: string): Set<number> {
    const ids = raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => {
            const n = Number(s);
            if (!Number.isInteger(n) || n <= 0) {
                console.error(`❌ Invalid user ID: "${s}" — must be a positive integer`);
                process.exit(1);
            }
            return n;
        });

    if (ids.length === 0) {
        console.error(`❌ ALLOWED_USER_IDS must contain at least one user ID`);
        process.exit(1);
    }

    return new Set(ids);
}

const llmApiKey = requireEnv("LLM_API_KEY");
const llmBaseUrl = process.env.LLM_BASE_URL ?? "https://integrate.api.nvidia.com/v1";

export const config: Config = {
    TELEGRAM_BOT_TOKEN: requireEnv("TELEGRAM_BOT_TOKEN"),

    // Tool-calling model
    LLM_API_KEY: llmApiKey,
    LLM_BASE_URL: llmBaseUrl,
    LLM_MODEL: process.env.LLM_MODEL ?? "meta/llama-3.3-70b-instruct",

    // Reasoning model (defaults to same provider if not set)
    REASONING_API_KEY: process.env.REASONING_API_KEY ?? llmApiKey,
    REASONING_BASE_URL: process.env.REASONING_BASE_URL ?? llmBaseUrl,
    REASONING_MODEL: process.env.REASONING_MODEL ?? "nvidia/llama-3.3-nemotron-super-49b-v1.5",

    // Voice transcription model
    VOICE_API_KEY: process.env.VOICE_API_KEY ?? llmApiKey,
    VOICE_BASE_URL: process.env.VOICE_BASE_URL ?? "https://integrate.api.nvidia.com/v1",
    VOICE_MODEL: process.env.VOICE_MODEL ?? "google/gemma-3n-e4b-it",

    // Vision model — llama-3.2-11b-vision-instruct is confirmed on NVIDIA NIM
    VISION_MODEL: process.env.VISION_MODEL ?? "meta/llama-3.2-11b-vision-instruct",

    // Supabase
    SUPABASE_URL: requireEnv("SUPABASE_URL"),
    SUPABASE_ANON_KEY: requireEnv("SUPABASE_ANON_KEY"),

    // GitHub & Vercel
    GITHUB_TOKEN: process.env.GITHUB_TOKEN ?? "",
    VERCEL_TOKEN: process.env.VERCEL_TOKEN ?? "",

    // 🇩🇰 Operations Manager (all optional — missing keys handled gracefully in each tool)
    FIRECRAWL_API_KEY: process.env.FIRECRAWL_API_KEY ?? "",
    GOOGLE_SHEETS_ID: process.env.GOOGLE_SHEETS_ID ?? "1OM9jcxa2TvoXahZn-dEu4I9KM9jfP3fb",
    GOOGLE_SERVICE_ACCOUNT_JSON: process.env.GOOGLE_SERVICE_ACCOUNT_JSON ?? "",
    GMAIL_EMAIL: process.env.GMAIL_EMAIL ?? "",
    GMAIL_APP_PASSWORD: process.env.GMAIL_APP_PASSWORD ?? "",
    APIFY_API_TOKEN: process.env.APIFY_API_TOKEN ?? "",

    // Failover
    FAILOVER_MODELS: process.env.FAILOVER_MODELS ?? "",
    LLM_TIMEOUT_MS: parseInt(process.env.LLM_TIMEOUT_MS ?? "90000", 10) || 90000,

    // Ollama
    OLLAMA_ENABLED: process.env.OLLAMA_ENABLED === "true",
    OLLAMA_BASE_URL: process.env.OLLAMA_BASE_URL ?? "http://localhost:11434/v1",
    OLLAMA_MODEL: process.env.OLLAMA_MODEL ?? "llama3.2",
    OLLAMA_REASONING_MODEL: process.env.OLLAMA_REASONING_MODEL ?? process.env.OLLAMA_MODEL ?? "llama3.2",

    ALLOWED_USER_IDS: parseUserIds(requireEnv("ALLOWED_USER_IDS")),
    MAX_AGENT_ITERATIONS: Math.max(
        1,
        parseInt(process.env.MAX_AGENT_ITERATIONS ?? "10", 10) || 10
    ),
    LOG_LEVEL: (process.env.LOG_LEVEL as Config["LOG_LEVEL"]) ?? "info",
};
