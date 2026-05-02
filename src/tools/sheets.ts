import { google } from "googleapis";
import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── Google Sheets Integration ───────────────────────────────────────────────
// Column schema matches the user's actual sheet (screenshot):
// A:#  B:Business Name  C:Phone  D:Email  E:Website  F:Score
// G:LinkedIn  H:Demo URL  I:Notes  J:Status  K:Added

const SPREADSHEET_ID = process.env.GOOGLE_SHEETS_ID ?? "1OM9jcxa2TvoXahZn-dEu4I9KM9jfP3fb";
const SERVICE_ACCOUNT_JSON_B64 = process.env.GOOGLE_SERVICE_ACCOUNT_JSON ?? "";

const HEADERS = [
    "#", "Business Name", "Phone", "Email", "Website",
    "Score", "LinkedIn", "Demo URL", "Notes", "Status", "Added",
];
const SHEET_NAME = "Sheet1"; // default Google Sheets tab name

// ─── Auth ─────────────────────────────────────────────────────────────────────

function getAuthClient() {
    if (!SERVICE_ACCOUNT_JSON_B64) {
        throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON env var is not set.");
    }
    const jsonStr = Buffer.from(SERVICE_ACCOUNT_JSON_B64, "base64").toString("utf-8");
    const credentials = JSON.parse(jsonStr) as Record<string, string>;
    return new google.auth.GoogleAuth({
        credentials,
        scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
}

function getSheetsClient() {
    return google.sheets({ version: "v4", auth: getAuthClient() });
}

// ─── Ensure header row ────────────────────────────────────────────────────────

async function ensureHeaders(): Promise<void> {
    const sheets = getSheetsClient();
    const res = await sheets.spreadsheets.values.get({
        spreadsheetId: SPREADSHEET_ID,
        range: `${SHEET_NAME}!A1:K1`,
    });
    const existing = res.data.values?.[0] ?? [];
    if (existing.length === 0 || existing[0] !== "#") {
        await sheets.spreadsheets.values.update({
            spreadsheetId: SPREADSHEET_ID,
            range: `${SHEET_NAME}!A1:K1`,
            valueInputOption: "RAW",
            requestBody: { values: [HEADERS] },
        });
        logger.info("Sheets: header row created");
    }
}

// ─── Next row number ──────────────────────────────────────────────────────────

async function getNextRowNumber(): Promise<number> {
    const sheets = getSheetsClient();
    const res = await sheets.spreadsheets.values.get({
        spreadsheetId: SPREADSHEET_ID,
        range: `${SHEET_NAME}!A:A`,
    });
    return (res.data.values?.length ?? 1); // header is row 1, so next data row = length
}

// ─── Tool 1: sheets_append_leads ──────────────────────────────────────────────

export interface LeadRow {
    name: string;
    phone?: string;
    email?: string;
    website?: string;
    score?: number;
    linkedin?: string;
    demo_url?: string;
    notes?: string;
    status?: string;
}

const sheetsAppendLeadsTool: ToolDefinition = {
    name: "sheets_append_leads",
    description:
        "Append one or more lead rows to the Google Sheet. " +
        "Columns: name (required), phone, email, website, score (1-10), linkedin, demo_url, notes, status. " +
        "The # column is auto-filled. Creates the header row if the sheet is empty.",
    inputSchema: {
        type: "object",
        properties: {
            leads: {
                type: "array",
                description: "Array of lead objects to append",
                items: {
                    type: "object",
                    properties: {
                        name:     { type: "string" },
                        phone:    { type: "string" },
                        email:    { type: "string" },
                        website:  { type: "string" },
                        score:    { type: "number", description: "Priority score 1-10 (7-10 = priority leads)" },
                        linkedin: { type: "string" },
                        demo_url: { type: "string" },
                        notes:    { type: "string" },
                        status:   { type: "string", description: "e.g. New, Sent, Skip" },
                    },
                    required: ["name"],
                },
            },
        },
        required: ["leads"],
    },
    async execute(input) {
        const leads = input.leads as LeadRow[];
        try {
            await ensureHeaders();
            const sheets = getSheetsClient();
            const now = new Date().toLocaleDateString("da-DK"); // DD/MM/YYYY for Danish locale
            let nextNum = await getNextRowNumber(); // first data row index (#1, #2, ...)

            const rows = leads.map((l) => [
                nextNum++,              // A: #
                l.name ?? "",           // B: Business Name
                l.phone ?? "",          // C: Phone
                l.email ?? "",          // D: Email
                l.website ?? "",        // E: Website
                l.score ?? "",          // F: Score
                l.linkedin ?? "",       // G: LinkedIn
                l.demo_url ?? "",       // H: Demo URL
                l.notes ?? "",          // I: Notes
                l.status ?? "New",      // J: Status
                now,                    // K: Added
            ]);

            await sheets.spreadsheets.values.append({
                spreadsheetId: SPREADSHEET_ID,
                range: `${SHEET_NAME}!A:K`,
                valueInputOption: "RAW",
                insertDataOption: "INSERT_ROWS",
                requestBody: { values: rows },
            });

            logger.info("Sheets: leads appended", { count: rows.length });
            return JSON.stringify({ success: true, rows_added: rows.length });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger.error("Sheets append failed", { error: msg });
            return JSON.stringify({ success: false, error: msg });
        }
    },
};

// ─── Tool 2: sheets_update_row_status ─────────────────────────────────────────
// Updates Status (col J) and optionally Demo URL (col H) for a row.

const sheetsUpdateRowStatusTool: ToolDefinition = {
    name: "sheets_update_row_status",
    description:
        "Update the 'Status' column (J) and optionally the 'Demo URL' column (H) for a specific row. " +
        "Row 1 is the header — data starts at row 2. " +
        "Use this to mark rows as 'Sent', 'Skip', etc.",
    inputSchema: {
        type: "object",
        properties: {
            row_number: { type: "number", description: "Sheet row number (2 = first data row)" },
            status:     { type: "string", description: "New status value (e.g. 'Sent', 'Skip', 'Error')" },
            demo_url:   { type: "string", description: "Optional Demo URL to write into column H" },
        },
        required: ["row_number", "status"],
    },
    async execute(input) {
        const rowNumber = input.row_number as number;
        const status = input.status as string;
        const demoUrl = input.demo_url as string | undefined;
        try {
            const sheets = getSheetsClient();
            await sheets.spreadsheets.values.update({
                spreadsheetId: SPREADSHEET_ID,
                range: `${SHEET_NAME}!J${rowNumber}`,
                valueInputOption: "RAW",
                requestBody: { values: [[status]] },
            });
            if (demoUrl !== undefined) {
                await sheets.spreadsheets.values.update({
                    spreadsheetId: SPREADSHEET_ID,
                    range: `${SHEET_NAME}!H${rowNumber}`,
                    valueInputOption: "RAW",
                    requestBody: { values: [[demoUrl]] },
                });
            }
            logger.info("Sheets: row status updated", { rowNumber, status });
            return JSON.stringify({ success: true, row_number: rowNumber, new_status: status });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger.error("Sheets update row failed", { error: msg });
            return JSON.stringify({ success: false, error: msg });
        }
    },
};

// ─── Tool 3: sheets_poll_demo_urls ────────────────────────────────────────────
// Finds rows where Demo URL (H) is filled but Status (J) is still "New" or empty.

export interface PendingOutreach {
    row_number: number;
    name: string;
    phone: string;
    email: string;
    website: string;
    score: string;
    linkedin: string;
    demo_url: string;
    notes: string;
}

const sheetsPollDemoUrlsTool: ToolDefinition = {
    name: "sheets_poll_demo_urls",
    description:
        "Scan the Google Sheet for rows that have a Demo URL (column H) but Status is still 'New' or empty (column J). " +
        "Returns all such rows as pending outreach items. " +
        "This is the trigger for the outreach loop — call this from the scheduled monitor. " +
        "Returns an empty array if no rows are ready.",
    inputSchema: { type: "object", properties: {}, required: [] },
    async execute() {
        try {
            const sheets = getSheetsClient();
            const res = await sheets.spreadsheets.values.get({
                spreadsheetId: SPREADSHEET_ID,
                range: `${SHEET_NAME}!A:K`,
            });

            const rows = res.data.values ?? [];
            if (rows.length <= 1) return JSON.stringify({ pending: [], count: 0 });

            const pending: PendingOutreach[] = [];

            for (let i = 1; i < rows.length; i++) {
                const row = rows[i];
                const name     = row[1] ?? "";
                const phone    = row[2] ?? "";
                const email    = row[3] ?? "";
                const website  = row[4] ?? "";
                const score    = row[5] ?? "";
                const linkedin = row[6] ?? "";
                const demoUrl  = row[7] ?? "";
                const notes    = row[8] ?? "";
                const status   = row[9] ?? "";

                // Trigger: Demo URL set AND status is New/empty
                if (demoUrl.trim() !== "" && (status.trim() === "" || status.trim().toLowerCase() === "new")) {
                    pending.push({
                        row_number: i + 1,
                        name, phone, email, website, score, linkedin, demo_url: demoUrl, notes,
                    });
                }
            }

            logger.info("Sheets: poll complete", { pending_count: pending.length });
            return JSON.stringify({
                pending,
                count: pending.length,
                message: pending.length === 0
                    ? "No rows with Demo URL ready for outreach."
                    : `Found ${pending.length} rows ready for outreach.`,
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger.error("Sheets poll failed", { error: msg });
            return JSON.stringify({ success: false, error: msg });
        }
    },
};

// ─── Tool 4: sheets_read_rows ─────────────────────────────────────────────────
// Read all rows from the sheet so the bot knows what's currently there.

const sheetsReadRowsTool: ToolDefinition = {
    name: "sheets_read_rows",
    description:
        "Read all rows from the Google Sheet. Returns each row with its row number, " +
        "name, phone, email, website, score, linkedin, demo_url, notes, status, and added date. " +
        "Call this first before editing any rows so you know the current state.",
    inputSchema: {
        type: "object",
        properties: {
            limit: { type: "number", description: "Max rows to return (default: 50)" },
        },
    },
    async execute(input) {
        try {
            const sheets = getSheetsClient();
            const res = await sheets.spreadsheets.values.get({
                spreadsheetId: SPREADSHEET_ID,
                range: `${SHEET_NAME}!A:K`,
            });
            const rows = res.data.values ?? [];
            if (rows.length <= 1) return JSON.stringify({ rows: [], count: 0, message: "Sheet is empty." });

            const limit = Math.min((input.limit as number) || 50, 200);
            const dataRows = rows.slice(1, limit + 1).map((row, i) => ({
                row_number: i + 2,          // row 1 is header
                num:        row[0]  ?? "",
                name:       row[1]  ?? "",
                phone:      row[2]  ?? "",
                email:      row[3]  ?? "",
                website:    row[4]  ?? "",
                score:      row[5]  ?? "",
                linkedin:   row[6]  ?? "",
                demo_url:   row[7]  ?? "",
                notes:      row[8]  ?? "",
                status:     row[9]  ?? "",
                added:      row[10] ?? "",
            }));

            logger.info("Sheets: rows read", { count: dataRows.length });
            return JSON.stringify({ rows: dataRows, count: dataRows.length });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger.error("Sheets read rows failed", { error: msg });
            return JSON.stringify({ success: false, error: msg });
        }
    },
};

// ─── Tool 5: sheets_update_row ────────────────────────────────────────────────
// Update any combination of fields in a specific row by row number.
// Column map: A=#  B=Name  C=Phone  D=Email  E=Website  F=Score
//             G=LinkedIn  H=Demo URL  I=Notes  J=Status  K=Added

const COL = {
    name:     "B", phone: "C", email:    "D", website: "E",
    score:    "F", linkedin: "G", demo_url: "H", notes:   "I",
    status:   "J",
} as const;

const sheetsUpdateRowTool: ToolDefinition = {
    name: "sheets_update_row",
    description:
        "Update any fields in a specific row of the Google Sheet by row number. " +
        "Row 1 is the header — data starts at row 2. " +
        "Pass only the fields you want to change. Any field left blank will not be touched. " +
        "Use this to fix phone/email, add a website, change score, add LinkedIn, set Demo URL, update notes or status.",
    inputSchema: {
        type: "object",
        properties: {
            row_number: { type: "number", description: "Sheet row number to update (2 = first data row)" },
            name:     { type: "string" },
            phone:    { type: "string" },
            email:    { type: "string" },
            website:  { type: "string" },
            score:    { type: "number" },
            linkedin: { type: "string" },
            demo_url: { type: "string" },
            notes:    { type: "string" },
            status:   { type: "string" },
        },
        required: ["row_number"],
    },
    async execute(input) {
        const rowNumber = input.row_number as number;
        const sheets = getSheetsClient();
        const updates: Promise<unknown>[] = [];

        const fields: Array<[keyof typeof COL, unknown]> = [
            ["name",     input.name],
            ["phone",    input.phone],
            ["email",    input.email],
            ["website",  input.website],
            ["score",    input.score],
            ["linkedin", input.linkedin],
            ["demo_url", input.demo_url],
            ["notes",    input.notes],
            ["status",   input.status],
        ];

        for (const [field, value] of fields) {
            if (value === undefined || value === null || value === "") continue;
            const col = COL[field];
            updates.push(
                sheets.spreadsheets.values.update({
                    spreadsheetId: SPREADSHEET_ID,
                    range: `${SHEET_NAME}!${col}${rowNumber}`,
                    valueInputOption: "RAW",
                    requestBody: { values: [[value]] },
                })
            );
        }

        if (updates.length === 0) {
            return JSON.stringify({ success: false, error: "No fields provided to update." });
        }

        try {
            await Promise.all(updates);
            logger.info("Sheets: row updated", { rowNumber, fields: fields.filter(([, v]) => v !== undefined).map(([f]) => f) });
            return JSON.stringify({ success: true, row_number: rowNumber, updated_fields: fields.filter(([, v]) => v !== undefined).map(([f]) => f) });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger.error("Sheets update row failed", { error: msg });
            return JSON.stringify({ success: false, error: msg });
        }
    },
};
export const sheetsTools: ToolDefinition[] = [
    sheetsAppendLeadsTool,
    sheetsUpdateRowStatusTool,
    sheetsPollDemoUrlsTool,
    sheetsReadRowsTool,
    sheetsUpdateRowTool,
];
