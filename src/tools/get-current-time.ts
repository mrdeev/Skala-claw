import type { ToolDefinition } from "./registry.js";

export const getCurrentTimeTool: ToolDefinition = {
    name: "get_current_time",
    description:
        "Get the current date and time. Use this when the user asks for the current time, date, or when you need to know the current moment.",
    inputSchema: {
        type: "object" as const,
        properties: {
            timezone: {
                type: "string",
                description:
                    'IANA timezone name (e.g. "America/New_York", "Europe/London"). Defaults to system timezone if not specified.',
            },
        },
        required: [],
    },
    async execute(input: Record<string, unknown>): Promise<string> {
        const timezone = (input.timezone as string) || undefined;

        try {
            const now = new Date();
            const formatter = new Intl.DateTimeFormat("en-US", {
                timeZone: timezone,
                weekday: "long",
                year: "numeric",
                month: "long",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                timeZoneName: "long",
                hour12: false,
            });

            return JSON.stringify({
                formatted: formatter.format(now),
                iso: now.toISOString(),
                timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
                unix: Math.floor(now.getTime() / 1000),
            });
        } catch {
            return JSON.stringify({
                error: `Invalid timezone: "${timezone}". Use IANA format like "America/New_York".`,
            });
        }
    },
};
