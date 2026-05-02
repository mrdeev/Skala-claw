import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";
import type { CvrLead } from "./leads.js";
import type { AuditResult } from "./auditor.js";
import type { PendingOutreach } from "./sheets.js";

// ─── Operations Manager Orchestrator ─────────────────────────────────
// High-level pipeline tools that chain CVR search → audit → sheets sync
// and the outreach monitor loop.

// Re-import the actual execute functions via dynamic tool registry lookup.
// We call the underlying fetch/API logic directly here for coordination
// without circular imports — the individual tools handle all API calls.

// ─── Inline helpers (thin wrappers around fetch) ──────────────────────
// These duplicate the core API calls to avoid circular imports.

async function cvrSearch(keyword: string, city?: string): Promise<CvrLead[]> {
    const params = new URLSearchParams({ search: keyword, country: "dk" });
    if (city) params.set("town", city);

    const response = await fetch(`https://cvrapi.dk/api?${params.toString()}`, {
        headers: { "User-Agent": "SkalaClaw-OpsManager/1.0" },
    });

    if (!response.ok) return [];

    const raw = await response.json() as Record<string, unknown> | Record<string, unknown>[];
    const items = Array.isArray(raw) ? raw : [raw];

    return items.slice(0, 20).map((item) => {
        const name = String(item.name ?? item.navn ?? "").trim();
        const cvr = String(item.vat ?? item.cvr ?? "").trim();
        const website = (item.website as string | null) ?? null;
        const email = (item.email as string | null) ?? null;
        const phone = (item.phone as string | null) ?? null;
        const city = (item.city as string | null) ?? null;
        const address = (item.address as string | null) ?? null;
        const industry = null;
        const status: "ok" | "incomplete" = (!website && !email) ? "incomplete" : "ok";
        return { name, cvr, website, website_source: website ? "cvr" as const : null, email, phone, city, address, industry, status };
    }).filter((l) => l.name && l.cvr);
}

async function firecrawlScrape(url: string): Promise<string | null> {
    const apiKey = process.env.FIRECRAWL_API_KEY ?? "";
    if (!apiKey) return null;

    const response = await fetch("https://api.firecrawl.dev/v1/scrape", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }),
    });

    if (!response.ok) return null;

    const data = await response.json() as { success: boolean; data?: { markdown?: string } };
    return data.data?.markdown ?? null;
}

async function llmAnalyze(url: string, markdown: string): Promise<{ score: number; top_weaknesses: string; summary_danish: string }> {
    const apiKey = process.env.LLM_API_KEY ?? "";
    const baseUrl = process.env.LLM_BASE_URL ?? "https://integrate.api.nvidia.com/v1";
    const model = process.env.LLM_MODEL ?? "meta/llama-3.3-70b-instruct";

    // Deterministic checks
    const noSsl    = url.startsWith("http://") ? 10 : 0;
    const lower    = markdown.toLowerCase();
    const noSocial = ["facebook", "instagram", "linkedin", "twitter"].some((s) => lower.includes(s)) ? 0 : 5;
    const noMobile = lower.includes("viewport") ? 0 : 15;

    const snippet = markdown.slice(0, 4000);
    const response = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            model,
            messages: [
                { role: "system", content: "You are a web design auditor. Score websites 0-100. Respond ONLY with valid JSON." },
                {
                    role: "user",
                    content: `Score ${url} (pre-scored: no_ssl=${noSsl}, no_social=${noSocial}, no_mobile=${noMobile}).\n\nContent:\n\`\`\`\n${snippet}\n\`\`\`\n\nRespond ONLY with JSON:\n{"outdated_design":<0-20>,"missing_cta":<0-15>,"slow_heavy":<0-15>,"poor_seo":<0-10>,"broken_links":<0-5>,"summary_danish":"<kort dansk sætning>"}`,
                },
            ],
            temperature: 0.2,
            max_tokens: 300,
        }),
    });

    if (!response.ok) return { score: 0, top_weaknesses: "Audit fejlede", summary_danish: "Analysen fejlede." };

    const completion = await response.json() as { choices: Array<{ message: { content: string } }> };
    const raw = completion.choices[0]?.message?.content ?? "{}";
    const cleaned = raw.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();

    try {
        const p = JSON.parse(cleaned) as {
            outdated_design?: number; missing_cta?: number; slow_heavy?: number;
            poor_seo?: number; broken_links?: number; summary_danish?: string;
        };
        const outdated  = Math.min(20, Math.max(0, Math.round(p.outdated_design ?? 10)));
        const cta       = Math.min(15, Math.max(0, Math.round(p.missing_cta    ?? 8)));
        const slow      = Math.min(15, Math.max(0, Math.round(p.slow_heavy     ?? 5)));
        const seo       = Math.min(10, Math.max(0, Math.round(p.poor_seo       ?? 5)));
        const broken    = Math.min(5,  Math.max(0, Math.round(p.broken_links   ?? 0)));
        const total     = Math.min(100, outdated + noMobile + cta + slow + noSsl + seo + noSocial + broken);

        // Build top weaknesses label
        const factors: [number, string][] = [
            [outdated,  "Outdated design"], [noMobile, "No mobile"],
            [cta,       "No booking/CTA"],  [slow,     "Slow page"],
            [noSsl,     "HTTP only"],        [seo,      "Poor SEO"],
            [noSocial,  "No social"],        [broken,   "Broken links"],
        ];
        const top = factors.filter(([pts]) => pts > 0).sort(([a], [b]) => b - a)
            .slice(0, 3).map(([, l]) => l).join(", ") || "Minor issues";

        return { score: total, top_weaknesses: top, summary_danish: p.summary_danish ?? "Hjemmesiden har forbedringsmuligheder." };
    } catch {
        return { score: 30, top_weaknesses: "Audit parse error", summary_danish: "Analysen fejlede." };
    }
}

// ─── Tool 1: ops_run_lead_pipeline ────────────────────────────────────

const opsRunLeadPipelineTool: ToolDefinition = {
    name: "ops_run_lead_pipeline",
    description:
        "🇩🇰 MAIN PIPELINE: Search for Danish business leads by keyword/city, audit each website, and sync all results to the Google Sheet. " +
        "This is the primary lead generation command. One call does everything: CVR search → Firecrawl audit → Google Sheets append. " +
        "Marks unreachable websites as 'Incomplete' in the sheet. " +
        "Example: ops_run_lead_pipeline({keyword: 'frisør', city: 'Odense', max_leads: 5})",
    inputSchema: {
        type: "object",
        properties: {
            keyword: {
                type: "string",
                description: "Business type to search for (e.g. 'tømrer', 'restaurant', 'el-installatør')",
            },
            city: {
                type: "string",
                description: "Danish city (e.g. 'Aarhus', 'København', 'Odense')",
            },
            max_leads: {
                type: "number",
                description: "Max number of leads to process (default: 5, max: 15)",
            },
            skip_audit: {
                type: "boolean",
                description: "If true, skip Firecrawl audit and just sync raw CVR data to the sheet (faster, default: false)",
            },
        },
        required: ["keyword"],
    },
    async execute(input) {
        const keyword = input.keyword as string;
        const city = input.city as string | undefined;
        const maxLeads = Math.min((input.max_leads as number) || 5, 15);
        const skipAudit = (input.skip_audit as boolean) ?? false;

        logger.info("Ops: starting lead pipeline", { keyword, city, maxLeads, skipAudit });

        const results: {
            name: string;
            phone?: string;
            cvr?: string;
            website: string;
            email: string;
            score?: number;
            linkedin?: string;
            notes?: string;
            status: string;
        }[] = [];

        // Step 1: CVR search
        let leads: CvrLead[] = [];
        try {
            leads = await cvrSearch(keyword, city);
        } catch (err) {
            return JSON.stringify({ error: `CVR-søgning fejlede: ${err instanceof Error ? err.message : String(err)}` });
        }

        const actionableLeads = leads
            .filter((l) => l.website || l.email)
            .slice(0, maxLeads);

        logger.info("Ops: CVR results", { total: leads.length, actionable: actionableLeads.length });

        // Step 2: Audit each lead
        for (const lead of actionableLeads) {
            let auditScore = 0;
            let topWeaknesses = "";
            let rowStatus = "";

            if (!skipAudit && lead.website) {
                try {
                    const markdown = await firecrawlScrape(lead.website);
                    if (markdown && markdown.length > 50) {
                        const analysis = await llmAnalyze(lead.website, markdown);
                        auditScore    = analysis.score;
                        topWeaknesses = analysis.top_weaknesses;
                    } else {
                        topWeaknesses = "Site unreachable or empty";
                        rowStatus = "Incomplete";
                    }
                } catch {
                    topWeaknesses = "Audit failed";
                    rowStatus = "Incomplete";
                }
            }

            results.push({
                name: lead.name,
                phone: lead.phone ?? "",
                cvr: lead.cvr,
                website: lead.website ?? "",
                email: lead.email ?? "",
                score: auditScore || undefined,
                notes: topWeaknesses,
                status: rowStatus,
            });
        }

        // Add incomplete leads (no website/email)
        const incompleteLeads = leads.filter((l) => !l.website && !l.email).slice(0, 3);
        for (const lead of incompleteLeads) {
            results.push({
                name: lead.name,
                phone: lead.phone ?? "",
                cvr: lead.cvr,
                website: "",
                email: "",
                notes: "Ingen hjemmeside eller e-mail i CVR-registret",
                status: "Incomplete",
            });
        }

        // Step 3: Sync to Google Sheets
        let sheetsResult: { rows_added?: number; error?: string } = {};
        try {
            const { google } = await import("googleapis");
            const serviceAccountB64 = process.env.GOOGLE_SERVICE_ACCOUNT_JSON ?? "";
            const spreadsheetId = process.env.GOOGLE_SHEETS_ID ?? "1OM9jcxa2TvoXahZn-dEu4I9KM9jfP3fb";

            if (serviceAccountB64) {
                const credentials = JSON.parse(Buffer.from(serviceAccountB64, "base64").toString("utf-8"));
                const auth = new google.auth.GoogleAuth({ credentials, scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
                const sheets = google.sheets({ version: "v4", auth });

                // Check / create headers (new schema)
                const HEADERS = ["#", "Business Name", "Phone", "Email", "Website", "Score", "LinkedIn", "Demo URL", "Notes", "Status", "Added"];
                const headerRes = await sheets.spreadsheets.values.get({
                    spreadsheetId,
                    range: "Sheet1!A1:K1",
                });
                if (!headerRes.data.values?.[0]?.includes("#")) {
                    await sheets.spreadsheets.values.update({
                        spreadsheetId,
                        range: "Sheet1!A1:K1",
                        valueInputOption: "RAW",
                        requestBody: { values: [HEADERS] },
                    });
                }

                // Get next row number
                const countRes = await sheets.spreadsheets.values.get({ spreadsheetId, range: "Sheet1!A:A" });
                let nextNum = countRes.data.values?.length ?? 1;

                const now = new Date().toLocaleDateString("da-DK");
                const rows = results.map((r) => [
                    nextNum++,          // A: #
                    r.name,             // B: Business Name
                    r.phone ?? "",      // C: Phone
                    r.email,            // D: Email
                    r.website,          // E: Website
                    r.score ?? "",      // F: Score
                    r.linkedin ?? "",   // G: LinkedIn
                    "",                 // H: Demo URL (filled by user)
                    r.notes ?? "",      // I: Notes (weaknesses summary)
                    r.status || "New",  // J: Status
                    now,                // K: Added
                ]);

                await sheets.spreadsheets.values.append({
                    spreadsheetId,
                    range: "Sheet1!A:K",
                    valueInputOption: "RAW",
                    insertDataOption: "INSERT_ROWS",
                    requestBody: { values: rows },
                });

                sheetsResult = { rows_added: rows.length };
                logger.info("Ops: leads synced to sheet", { count: rows.length });
            } else {
                sheetsResult = { error: "GOOGLE_SERVICE_ACCOUNT_JSON ikke konfigureret — leads ikke gemt i Sheet" };
            }
        } catch (err) {
            sheetsResult = { error: `Sheet sync fejlede: ${err instanceof Error ? err.message : String(err)}` };
        }

        return JSON.stringify({
            pipeline: "complete",
            keyword,
            city: city ?? null,
            leads_found: leads.length,
            leads_processed: results.length,
            audited: skipAudit ? 0 : actionableLeads.length,
            sheet: sheetsResult,
            results,
        });
    },
};

// ─── Tool 2: ops_monitor_and_outreach ────────────────────────────────

const opsMonitorAndOutreachTool: ToolDefinition = {
    name: "ops_monitor_and_outreach",
    description:
        "🔄 OUTREACH MONITOR: Scan the Google Sheet for rows where 'Demo URL' (column F) is filled but 'Outreach Status' (column G) is empty. " +
        "For each qualifying row, automatically send a personalized Danish email via Gmail AND find the owner on LinkedIn. " +
        "Updates each row status to 'Sent' or 'Error' after processing. " +
        "Schedule this with schedule_task to run automatically (e.g. every 30 minutes). " +
        "Set dry_run=true to preview without sending.",
    inputSchema: {
        type: "object",
        properties: {
            dry_run: {
                type: "boolean",
                description: "If true, find qualifying rows and preview outreach but do NOT send emails or LinkedIn messages (default: false)",
            },
        },
        required: [],
    },
    async execute(input) {
        const dryRun = (input.dry_run as boolean) ?? false;

        logger.info("Ops: starting outreach monitor", { dryRun });

        const spreadsheetId = process.env.GOOGLE_SHEETS_ID ?? "1OM9jcxa2TvoXahZn-dEu4I9KM9jfP3fb";
        const serviceAccountB64 = process.env.GOOGLE_SERVICE_ACCOUNT_JSON ?? "";
        const gmailEmail = process.env.GMAIL_EMAIL ?? "";
        const gmailPassword = process.env.GMAIL_APP_PASSWORD ?? "";

        if (!serviceAccountB64) {
            return JSON.stringify({ error: "GOOGLE_SERVICE_ACCOUNT_JSON ikke konfigureret" });
        }

        // Fetch sheet data
        let pendingRows: PendingOutreach[] = [];
        let sheets: ReturnType<typeof import("googleapis").google.sheets>;

        try {
            const { google } = await import("googleapis");
            const credentials = JSON.parse(Buffer.from(serviceAccountB64, "base64").toString("utf-8"));
            const auth = new google.auth.GoogleAuth({ credentials, scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
            sheets = google.sheets({ version: "v4", auth });

            const res = await sheets.spreadsheets.values.get({ spreadsheetId, range: "Sheet1!A:K" });
            const rows = res.data.values ?? [];

            for (let i = 1; i < rows.length; i++) {
                const row = rows[i];
                const demoUrl = row[7] ?? "";       // H: Demo URL
                const status  = row[9] ?? "";       // J: Status

                if (demoUrl.trim() && (status.trim() === "" || status.trim().toLowerCase() === "new")) {
                    pendingRows.push({
                        row_number: i + 1,
                        name:     row[1] ?? "",     // B: Business Name
                        phone:    row[2] ?? "",     // C: Phone
                        email:    row[3] ?? "",     // D: Email
                        website:  row[4] ?? "",     // E: Website
                        score:    row[5] ?? "",     // F: Score
                        linkedin: row[6] ?? "",     // G: LinkedIn
                        demo_url: demoUrl,          // H: Demo URL
                        notes:    row[8] ?? "",     // I: Notes
                    });
                }
            }
        } catch (err) {
            return JSON.stringify({ error: `Sheet polling fejlede: ${err instanceof Error ? err.message : String(err)}` });
        }

        if (pendingRows.length === 0) {
            return JSON.stringify({ status: "ok", message: "Ingen nye rækker fundet til outreach.", checked_at: new Date().toISOString() });
        }

        logger.info("Ops: found pending outreach rows", { count: pendingRows.length });

        const outcomes: {
            row_number: number;
            name: string;
            email_sent: boolean;
            linkedin_found: boolean;
            status: string;
            error?: string;
        }[] = [];

        for (const pending of pendingRows) {
            let emailSent = false;
            let linkedinFound = false;
            let finalStatus = "Sent";
            let errorMsg: string | undefined;

            const weaknessList = (pending.notes ?? "")
                .split(",")
                .map((w: string) => w.trim())
                .filter(Boolean);

            // Send email
            if (!dryRun && pending.email && gmailEmail && gmailPassword) {
                try {
                    const nodemailer = await import("nodemailer");
                    const transporter = nodemailer.default.createTransport({
                        service: "gmail",
                        auth: { user: gmailEmail, pass: gmailPassword },
                    });

                    const weaknessSentence = weaknessList.length > 0
                        ? weaknessList.slice(0, 2).map((w: string) => w.split(":").slice(1).join(":").trim()).join(" og ")
                        : "der er plads til forbedringer på jeres hjemmeside";

                    const body = `Hej ${pending.name},\n\nVi har set jeres hjemmeside og bemærket, at ${weaknessSentence}.\n\nDerfor har vi bygget en gratis demo til jer: ${pending.demo_url}\n\nUforpligtende — vi viser bare hvad der er muligt.\n\nMed venlig hilsen,\n[Dit Bureau]`;

                    await transporter.sendMail({
                        from: `"Web Design Agency" <${gmailEmail}>`,
                        to: pending.email,
                        subject: `Vi har bygget en gratis demo til ${pending.name} 🚀`,
                        text: body,
                    });
                    emailSent = true;
                } catch (err) {
                    errorMsg = `Email fejl: ${err instanceof Error ? err.message : String(err)}`;
                    finalStatus = "Error";
                    logger.error("Ops: email failed", { company: pending.name, error: errorMsg });
                }
            } else if (dryRun) {
                emailSent = true; // simulated
            }

            // LinkedIn search (non-blocking — failure doesn't block email success)
            const apifyToken = process.env.APIFY_API_TOKEN ?? "";
            if (apifyToken && !dryRun) {
                try {
                    const startRes = await fetch(
                        `https://api.apify.com/v2/acts/${encodeURIComponent(LINKEDIN_FINDER_ACTOR)}/runs?token=${apifyToken}&timeout=60`,
                        {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ names: [`${pending.name} ejer Danmark`], country: "Denmark" }),
                        },
                    );
                    linkedinFound = startRes.ok;
                } catch {
                    linkedinFound = false;
                }
            } else if (dryRun) {
                linkedinFound = true; // simulated
            }

            // Update row status in sheet
            if (!dryRun) {
                try {
                    await sheets!.spreadsheets.values.update({
                        spreadsheetId,
                        range: `Sheet1!J${pending.row_number}`,
                        valueInputOption: "RAW",
                        requestBody: { values: [[errorMsg ? "Error" : "Sent"]] },
                    });
                } catch (err) {
                    logger.error("Ops: failed to update row status", { row: pending.row_number });
                }
            }

            outcomes.push({
                row_number: pending.row_number,
                name: pending.name,
                email_sent: emailSent,
                linkedin_found: linkedinFound,
                status: finalStatus,
                ...(errorMsg ? { error: errorMsg } : {}),
            });
        }

        const sentCount = outcomes.filter((o) => o.status === "Sent").length;
        const errorCount = outcomes.filter((o) => o.status === "Error").length;

        return JSON.stringify({
            status: "complete",
            dry_run: dryRun,
            processed: outcomes.length,
            sent: sentCount,
            errors: errorCount,
            outcomes,
            message: dryRun
                ? `Dry run: ${outcomes.length} rækker ville blive behandlet.`
                : `Outreach sendt til ${sentCount} virksomheder. ${errorCount} fejl.`,
        });
    },
};

const LINKEDIN_FINDER_ACTOR = "scrapeverse/linkedin-user-profile-url-mass-finder-pay-per-event";

export const opsManagerTools: ToolDefinition[] = [
    opsRunLeadPipelineTool,
    opsMonitorAndOutreachTool,
];
