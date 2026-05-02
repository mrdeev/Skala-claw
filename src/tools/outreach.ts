import nodemailer from "nodemailer";
import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── Outreach Tools ───────────────────────────────────────────────────
// Gmail SMTP via nodemailer + Apify LinkedIn actor for Danish outreach.

const GMAIL_EMAIL = process.env.GMAIL_EMAIL ?? "";
const GMAIL_APP_PASSWORD = process.env.GMAIL_APP_PASSWORD ?? "";
const APIFY_API_TOKEN = process.env.APIFY_API_TOKEN ?? "";

const APIFY_BASE = "https://api.apify.com/v2";
// Apify actor for finding LinkedIn profile URLs by name
const LINKEDIN_FINDER_ACTOR = "scrapeverse/linkedin-user-profile-url-mass-finder-pay-per-event";

// ─── Gmail transporter ────────────────────────────────────────────────

function createTransporter() {
    return nodemailer.createTransport({
        service: "gmail",
        auth: {
            user: GMAIL_EMAIL,
            pass: GMAIL_APP_PASSWORD,
        },
    });
}

// ─── Email templates in Danish ────────────────────────────────────────

function buildEmailSubject(companyName: string): string {
    return `Vi har bygget en gratis demo til ${companyName} 🚀`;
}

function buildEmailBody(
    companyName: string,
    weaknesses: string[],
    demoUrl: string,
): string {
    // Build a natural Danish weakness sentence
    const weaknessLine = weaknesses.length > 0
        ? weaknesses
            .slice(0, 2)
            .map((w) => {
                // Extract human-readable part after the colon
                const parts = w.split(":");
                return parts.length > 1 ? parts.slice(1).join(":").trim() : w.trim();
            })
            .join(" og ")
        : "der er plads til forbedringer på jeres hjemmeside";

    return `Hej ${companyName},

Mit navn er [Dit Navn], og jeg driver et dansk webdesignbureau, der specialiserer sig i at hjælpe lokale virksomheder med at styrke deres online tilstedeværelse.

Vi har kigget på jeres nuværende hjemmeside, og vi bemærkede, at ${weaknessLine}. Dette kan påvirke, hvor mange kunder I får via nettet.

Derfor har vi taget initiativet og bygget en **gratis demo** til jer — en moderne, mobilvenlig version af jeres hjemmeside, som I kan se her:

👉 ${demoUrl}

Demoen er 100% gratis og forpligter jer til ingenting. Vi vil blot vise jer, hvad der er muligt.

Har I lyst til en uforpligtende snak om, hvad vi kan gøre for jeres forretning? Skriv tilbage, eller ring til os — vi er klar til at hjælpe.

Med venlig hilsen,
[Dit Navn]
[Dit Bureau]
[Telefon / Email]

---
*Du modtager denne e-mail, fordi vi fandt jeres virksomhed i det danske erhvervsregister (CVR). Ønsker du ikke at modtage fremtidige e-mails fra os, bedes du svare med "Afmeld".*`;
}

// ─── Tool 1: send_outreach_email ─────────────────────────────────────

const sendOutreachEmailTool: ToolDefinition = {
    name: "send_outreach_email",
    description:
        "Send a personalized Danish outreach email via Gmail to a business lead. " +
        "The email mentions their specific website weaknesses and includes a link to the demo. " +
        "Requires GMAIL_EMAIL and GMAIL_APP_PASSWORD environment variables. " +
        "Set dry_run=true to preview the email without sending it.",
    inputSchema: {
        type: "object",
        properties: {
            to_email: { type: "string", description: "Recipient email address" },
            company_name: { type: "string", description: "Name of the company" },
            weaknesses: {
                type: "array",
                items: { type: "string" },
                description: "List of website weakness strings from the audit (e.g. 'MANGLER_BOOKING: ...')",
            },
            demo_url: { type: "string", description: "URL to the demo website built for this lead" },
            dry_run: {
                type: "boolean",
                description: "If true, returns the email draft without sending it (default: false)",
            },
        },
        required: ["to_email", "company_name", "weaknesses", "demo_url"],
    },
    async execute(input) {
        const toEmail = input.to_email as string;
        const companyName = input.company_name as string;
        const weaknesses = (input.weaknesses as string[]) ?? [];
        const demoUrl = input.demo_url as string;
        const dryRun = (input.dry_run as boolean) ?? false;

        if (!GMAIL_EMAIL || !GMAIL_APP_PASSWORD) {
            return JSON.stringify({ success: false, error: "GMAIL_EMAIL or GMAIL_APP_PASSWORD not configured" });
        }

        const subject = buildEmailSubject(companyName);
        const body = buildEmailBody(companyName, weaknesses, demoUrl);

        if (dryRun) {
            return JSON.stringify({
                success: true,
                dry_run: true,
                to: toEmail,
                subject,
                body,
                note: "Email NOT sent (dry_run=true). Set dry_run=false to send.",
            });
        }

        try {
            const transporter = createTransporter();

            await transporter.sendMail({
                from: `"Web Design Agency" <${GMAIL_EMAIL}>`,
                to: toEmail,
                subject,
                text: body,
            });

            logger.info("Outreach email sent", { to: toEmail, company: companyName });

            return JSON.stringify({
                success: true,
                to: toEmail,
                company_name: companyName,
                subject,
                message: "Email sendt succesfuldt.",
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger.error("Email send failed", { to: toEmail, error: msg });
            return JSON.stringify({ success: false, error: msg });
        }
    },
};

// ─── Apify runner helper ──────────────────────────────────────────────

async function runApifyActor(
    actorId: string,
    input: Record<string, unknown>,
    timeoutSecs = 60,
): Promise<unknown[]> {
    if (!APIFY_API_TOKEN) throw new Error("APIFY_API_TOKEN is not configured");

    // Start the actor run
    const startRes = await fetch(
        `${APIFY_BASE}/acts/${encodeURIComponent(actorId)}/runs?token=${APIFY_API_TOKEN}&timeout=${timeoutSecs}`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
        },
    );

    if (!startRes.ok) {
        const err = await startRes.text();
        throw new Error(`Apify start failed: ${startRes.status} — ${err}`);
    }

    const startData = await startRes.json() as { data: { id: string; defaultDatasetId: string } };
    const runId = startData.data.id;
    const datasetId = startData.data.defaultDatasetId;

    logger.info("Apify actor started", { actorId, runId });

    // Poll for completion
    const pollIntervalMs = 3000;
    const maxPolls = Math.ceil((timeoutSecs * 1000) / pollIntervalMs);

    for (let i = 0; i < maxPolls; i++) {
        await new Promise((r) => setTimeout(r, pollIntervalMs));

        const statusRes = await fetch(
            `${APIFY_BASE}/actor-runs/${runId}?token=${APIFY_API_TOKEN}`,
        );
        const statusData = await statusRes.json() as { data: { status: string } };
        const status = statusData.data.status;

        if (status === "SUCCEEDED") {
            // Fetch results
            const dataRes = await fetch(
                `${APIFY_BASE}/datasets/${datasetId}/items?token=${APIFY_API_TOKEN}&format=json`,
            );
            const items = await dataRes.json() as unknown[];
            return items;
        }

        if (status === "FAILED" || status === "ABORTED" || status === "TIMED-OUT") {
            throw new Error(`Apify actor ${status}`);
        }
    }

    throw new Error(`Apify actor timed out after ${timeoutSecs}s`);
}

// ─── Tool 2: find_linkedin_and_connect ───────────────────────────────

const findLinkedInAndConnectTool: ToolDefinition = {
    name: "find_linkedin_and_connect",
    description:
        "Use Apify to find the LinkedIn profile URL of a business owner and send a connection request with a personalized Danish message about the demo. " +
        "Requires APIFY_API_TOKEN env var. " +
        "Set dry_run=true to find the LinkedIn profile without sending a connection request.",
    inputSchema: {
        type: "object",
        properties: {
            company_name: { type: "string", description: "Name of the company to find on LinkedIn" },
            demo_url: { type: "string", description: "Demo URL to mention in the connection message" },
            owner_name: {
                type: "string",
                description: "Optional: owner or contact name to target specifically",
            },
            dry_run: {
                type: "boolean",
                description: "If true, find the LinkedIn profile but do NOT send a connection request",
            },
        },
        required: ["company_name", "demo_url"],
    },
    async execute(input) {
        const companyName = input.company_name as string;
        const demoUrl = input.demo_url as string;
        const ownerName = input.owner_name as string | undefined;
        const dryRun = (input.dry_run as boolean) ?? false;

        if (!APIFY_API_TOKEN) {
            return JSON.stringify({ success: false, error: "APIFY_API_TOKEN is not configured" });
        }

        const searchName = ownerName
            ? `${ownerName} ${companyName} Denmark`
            : `${companyName} ejer Danmark`;

        const connectionMessage =
            `Hej! Jeg så jeres hjemmeside og tog initiativet til at bygge en gratis demo til ${companyName}. ` +
            `Se den her: ${demoUrl} — Ingen forpligtelse, bare en idé til hvad der er muligt. Kig gerne!`;

        try {
            logger.info("Apify: searching LinkedIn for company owner", { companyName, searchName });

            // Step 1: Find LinkedIn profile URL
            const profiles = await runApifyActor(
                LINKEDIN_FINDER_ACTOR,
                {
                    names: [searchName],
                    country: "Denmark",
                },
                90,
            );

            if (!profiles || profiles.length === 0) {
                return JSON.stringify({
                    success: false,
                    reason: "Ingen LinkedIn-profil fundet for denne virksomhed.",
                    company_name: companyName,
                });
            }

            const firstProfile = profiles[0] as Record<string, unknown>;
            const linkedinUrl = (firstProfile.profileUrl ?? firstProfile.url ?? firstProfile.linkedinUrl) as string | undefined;

            if (!linkedinUrl) {
                return JSON.stringify({
                    success: false,
                    reason: "Apify fandt en profil men ingen URL.",
                    raw: firstProfile,
                });
            }

            logger.info("LinkedIn profile found", { company: companyName, url: linkedinUrl });

            if (dryRun) {
                return JSON.stringify({
                    success: true,
                    dry_run: true,
                    company_name: companyName,
                    linkedin_url: linkedinUrl,
                    connection_message: connectionMessage,
                    note: "Dry run — forbindelsesanmodning IKKE sendt.",
                });
            }

            // Step 2: Send connection request via Apify LinkedIn actor
            // NOTE: Sending connection requests requires a logged-in LinkedIn session cookie.
            // This is typically done via Apify actors that accept session cookies.
            // We return the profile URL with instructions, as LinkedIn anti-bot measures
            // require a real session token from the user's own account.
            return JSON.stringify({
                success: true,
                company_name: companyName,
                linkedin_url: linkedinUrl,
                connection_message: connectionMessage,
                action_required:
                    "LinkedIn-profil fundet. For at sende en forbindelsesanmodning automatisk, " +
                    "tilføj din LinkedIn session cookie (LINKEDIN_SESSION_COOKIE) som env var. " +
                    "Du kan også sende forbindelsesanmodningen manuelt via URL'en ovenfor.",
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger.error("LinkedIn outreach failed", { company: companyName, error: msg });
            return JSON.stringify({ success: false, error: msg });
        }
    },
};

export const outreachTools: ToolDefinition[] = [
    sendOutreachEmailTool,
    findLinkedInAndConnectTool,
];
