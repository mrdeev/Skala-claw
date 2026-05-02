import { logger } from "../utils/logger.js";
import type { ToolDefinition } from "./registry.js";

// ─── CVR API Lead Discovery ───────────────────────────────────────────────────
//
// Strategy:
//   1. cvrapi.dk returns 1 result per query — we make multiple parallel queries
//      with keyword variations to collect more unique leads
//   2. When CVR has no website, we fallback to a Google web search to find the
//      business website from the name + city (owner data stays from CVR)

const CVR_API_BASE = "https://cvrapi.dk/api";
const LLM_API_KEY  = process.env.LLM_API_KEY  ?? "";
const LLM_BASE_URL = process.env.LLM_BASE_URL ?? "https://integrate.api.nvidia.com/v1";
const LLM_MODEL    = process.env.LLM_MODEL    ?? "meta/llama-3.3-70b-instruct";

export interface CvrLead {
    name: string;
    cvr: string;
    website: string | null;
    website_source: "cvr" | "google" | null;
    email: string | null;
    phone: string | null;
    city: string | null;
    address: string | null;
    industry: string | null;
    status: "ok" | "incomplete";
    incomplete_reason?: string;
}

// ─── Single CVR query ─────────────────────────────────────────────────────────

async function queryCVR(keyword: string, city?: string): Promise<CvrLead | null> {
    const params = new URLSearchParams({ search: keyword, country: "dk" });
    if (city) params.set("town", city);

    try {
        const response = await fetch(`${CVR_API_BASE}?${params.toString()}`, {
            headers: { "User-Agent": "SkalaClaw-LeadFinder/1.0" },
        });
        if (!response.ok) return null;

        const raw = await response.json() as Record<string, unknown>;
        // API returns error object if not found
        if (raw.errno || raw.error) return null;

        const name    = String(raw.name ?? raw.navn ?? "").trim();
        const cvr     = String(raw.vat  ?? raw.cvr  ?? "").trim();
        if (!name || !cvr) return null;

        const website = (raw.website as string | null) ?? null;
        const email   = (raw.email   as string | null) ?? null;
        const phone   = (raw.phone   as string | null) ?? null;
        const city_   = (raw.city    as string | null) ?? null;
        const address = (raw.address as string | null) ?? null;
        const industry = (raw.industrycode as string | null)
            ? `${raw.industrycode} - ${raw.industrydesc ?? ""}`
            : null;

        return {
            name, cvr, website, website_source: website ? "cvr" : null,
            email, phone, city: city_, address, industry,
            status: (website || email) ? "ok" : "incomplete",
            incomplete_reason: (!website && !email) ? "No website or email in CVR registry" : undefined,
        };
    } catch {
        return null;
    }
}

// ─── Google search fallback for website discovery ─────────────────────────────
// When CVR has no website, search Google for the business name + city
// and extract the first credible business URL.

async function findWebsiteViaGoogle(name: string, city: string | null): Promise<string | null> {
    const firecrawlKey = process.env.FIRECRAWL_API_KEY ?? "";
    if (!firecrawlKey) return null;

    try {
        const response = await fetch("https://api.firecrawl.dev/v1/search", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${firecrawlKey}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                query: `${name} ${city ?? ""} Danmark`,
                limit: 3,
                lang: "da",
                country: "dk",
            }),
        });

        if (!response.ok) return null;

        const data = await response.json() as {
            success: boolean;
            data?: Array<{ url: string; title?: string }>;
        };

        if (!data.success || !data.data?.length) return null;

        // Filter out directories, social media, CVR sites — prefer the business's own domain
        const blacklist = ["facebook.com", "linkedin.com", "instagram.com", "cvr.dk",
            "proff.dk", "yelp.com", "tripadvisor", "google.com", "twitter.com",
            "eniro.dk", "krak.dk", "trustpilot", "wikipedia", "youtube"];

        const best = data.data.find((r) => {
            const url = r.url.toLowerCase();
            return !blacklist.some((b) => url.includes(b));
        });

        return best?.url ?? null;
    } catch {
        return null;
    }
}

// ─── Firecrawl contact scraper ────────────────────────────────────────────────
// When a lead has a website but CVR has no phone/email, scrape the business
// website's contact page and extract phone + email via LLM.

async function scrapeContactFromWebsite(
    websiteUrl: string
): Promise<{ phone: string | null; email: string | null }> {
    const firecrawlKey = process.env.FIRECRAWL_API_KEY ?? "";
    if (!firecrawlKey) return { phone: null, email: null };

    try {
        // Try /kontakt and /contact pages first, then fall back to homepage
        const baseUrl = websiteUrl.replace(/\/$/, "");
        const pagesToTry = [`${baseUrl}/kontakt`, `${baseUrl}/contact`, baseUrl];

        for (const pageUrl of pagesToTry) {
            const res = await fetch("https://api.firecrawl.dev/v1/scrape", {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${firecrawlKey}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    url: pageUrl,
                    formats: ["markdown"],
                    onlyMainContent: true,
                    timeout: 15000,
                }),
            });

            if (!res.ok) continue;
            const data = await res.json() as { success: boolean; data?: { markdown?: string } };
            const text = data.data?.markdown ?? "";
            if (!text || text.length < 50) continue;

            // Extract phone and email with LLM
            const llmRes = await fetch(`${LLM_BASE_URL}/chat/completions`, {
                method: "POST",
                headers: { Authorization: `Bearer ${LLM_API_KEY}`, "Content-Type": "application/json" },
                body: JSON.stringify({
                    model: LLM_MODEL,
                    max_tokens: 100,
                    messages: [{
                        role: "user",
                        content:
                            `Extract phone number and email from this webpage content. ` +
                            `Return ONLY a JSON object like {"phone": "+45 12 34 56 78", "email": "info@example.dk"} ` +
                            `Use null for missing fields. No explanation.\n\n${text.slice(0, 3000)}`,
                    }],
                }),
            });

            if (!llmRes.ok) continue;
            const llmData = await llmRes.json() as { choices: Array<{ message: { content: string } }> };
            const raw = llmData.choices?.[0]?.message?.content?.trim() ?? "";
            const clean = raw.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/i, "").trim();

            try {
                const parsed = JSON.parse(clean) as { phone?: string | null; email?: string | null };
                const phone = parsed.phone ?? null;
                const email = parsed.email ?? null;
                if (phone || email) {
                    logger.info("Contact scraped from website", { pageUrl, hasPhone: !!phone, hasEmail: !!email });
                    return { phone, email };
                }
            } catch { /* try next page */ }
        }

        return { phone: null, email: null };
    } catch (err) {
        logger.warn("Contact scrape failed", { websiteUrl, error: err instanceof Error ? err.message : String(err) });
        return { phone: null, email: null };
    }
}

// ─── LLM keyword expander ─────────────────────────────────────────────────────
// For broad terms like "consultants", generate specific sub-categories via LLM.

async function expandKeywordWithLLM(keyword: string, count: number): Promise<string[]> {
    if (!LLM_API_KEY) return [];
    try {
        const res = await fetch(`${LLM_BASE_URL}/chat/completions`, {
            method: "POST",
            headers: { Authorization: `Bearer ${LLM_API_KEY}`, "Content-Type": "application/json" },
            body: JSON.stringify({
                model: LLM_MODEL,
                max_tokens: 200,
                messages: [{
                    role: "user",
                    content:
                        `A user searched for "${keyword}" in a Danish business registry (CVR) to find leads. ` +
                        `Generate exactly ${count} specific Danish business sub-category search terms that fall under this broad keyword. ` +
                        `Return ONLY a JSON array of strings — no explanations, no markdown. ` +
                        `Use short terms (1-3 words) that would match actual company names in CVR registry. ` +
                        `Example for "restaurant": ["pizzeria","sushi","burger","bistro","cafe"] ` +
                        `Example for "consultants": ["managementkonsulent","IT-konsulent","HR-konsulent","finansiel rådgiver","rekrutteringsbureau"]`,
                }],
            }),
        });
        if (!res.ok) return [];
        const data = await res.json() as { choices: Array<{ message: { content: string } }> };
        const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
        // Strip markdown code fences if present
        const clean = raw.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/i, "").trim();
        const parsed = JSON.parse(clean);
        if (Array.isArray(parsed)) return parsed.slice(0, count).map(String);
        return [];
    } catch {
        return [];
    }
}

// ─── Built-in fallback synonym map (broad → specific) ─────────────────────────

const SYNONYM_MAP: Record<string, string[]> = {
    // Food & beverage
    restaurant:       ["pizzeria", "sushi", "burger", "bistro", "cafe", "takeaway", "grillbar"],
    cafe:             ["kaffebar", "bageri", "sandwich", "konditori", "tearoom"],
    bar:              ["pub", "cocktailbar", "natklub", "vinbar", "tapasbar"],
    // Hair & beauty
    frisør:           ["barber", "hårsalon", "frisørsalon", "neglesalon", "skønhedsklinik"],
    skønhed:          ["massageklinik", "spa", "kosmetik", "vipper", "solcenter"],
    // Construction & trades
    tømrer:           ["snedker", "bygningstømrer", "tagdækker", "stillads", "gulvlægger"],
    maler:            ["malermester", "facademaler", "gulvlægger", "spartel"],
    el:               ["elektriker", "el-installatør", "elinstallatør", "varmepumpe"],
    vvs:              ["vvs-installatør", "blikkenslager", "badeværelse", "fjernvarme"],
    håndværker:       ["tømrer", "maler", "elektriker", "vvs", "murer", "gulvmand"],
    murer:            ["murerfirma", "betonarbejde", "anlægsgartner", "flisemontør"],
    // Health
    tandlæge:         ["dental", "tandklinik", "tandlægehus", "tandregulering"],
    fysioterapi:      ["fysioterapeut", "kiropraktor", "massageklinik", "træningscenter"],
    psykolog:         ["psykologklinik", "terapi", "kognitiv terapi", "coach", "stressbehandling"],
    optiker:          ["brilleklinik", "kontaktlinser", "synstest"],
    // Professional services
    consultant:       ["managementkonsulent", "IT-konsulent", "HR-konsulent", "finansiel rådgiver", "rekrutteringsbureau"],
    consultants:      ["managementkonsulent", "IT-konsulent", "HR-konsulent", "finansiel rådgiver", "rekrutteringsbureau"],
    konsulent:        ["managementkonsulent", "IT-konsulent", "HR-konsulent", "rekruttering", "projektledelse"],
    konsulenter:      ["managementkonsulent", "IT-konsulent", "HR-konsulent", "rekruttering", "projektledelse"],
    rådgivning:       ["strategirådgiver", "ejendomsmægler", "forsikringsmægler", "revisionsselskab"],
    // Legal & finance
    advokat:          ["advokatfirma", "jurist", "juridisk", "ret og råd"],
    revisor:          ["regnskab", "bogfører", "revision", "skatterådgivning", "erhvervskonsulent"],
    forsikring:       ["forsikringsmægler", "livsforsikring", "erhvervsforsikring", "pension"],
    // IT & tech
    it:               ["softwareudvikling", "webbureau", "IT-support", "netværk", "cybersikkerhed"],
    software:         ["app-udvikling", "webshop", "AI-løsninger", "systemintegration"],
    marketing:        ["digital marketing", "SEO bureau", "sociale medier", "annoncering", "content bureau"],
    webdesign:        ["webbureau", "hjemmeside", "grafisk design", "UX design", "e-commerce"],
    // Retail
    butik:            ["tøjbutik", "skobutik", "elektronik", "møbelbutik", "blomsterhandler"],
    // Education
    skole:            ["efterskole", "privatskole", "sprogskole", "musikskole", "kursuscenter"],
    undervisning:     ["tutor", "sprogundervisning", "kursus", "online kurser", "certificering"],
    // Logistics & auto
    transport:        ["vognmand", "fragtfirma", "speditør", "budfirma", "lager"],
    bil:              ["autoværksted", "bilforhandler", "bilpleje", "dækskift", "lackering"],
    rengøring:        ["erhvervsrengøring", "vinduespolering", "ejendomsservice", "haveservice"],
    // Real estate
    ejendom:          ["ejendomsmægler", "ejendomsadministration", "boligforening", "udlejning", "projektsalg"],
};

// ─── Build keyword variations (async — uses LLM for unknowns) ─────────────────

async function buildKeywordVariations(
    keyword: string,
    city?: string,
    maxResults = 5,
): Promise<Array<{ keyword: string; city?: string }>> {
    const queries: Array<{ keyword: string; city?: string }> = [];
    queries.push({ keyword, city }); // always include exact term

    const lower = keyword.toLowerCase().trim();
    const needed = maxResults - 1;
    const builtIn = SYNONYM_MAP[lower] ?? [];

    // Add built-in synonyms
    for (const syn of builtIn.slice(0, needed)) queries.push({ keyword: syn, city });

    // If still need more, ask the LLM to expand
    if (queries.length < maxResults) {
        const llmNeeded = maxResults - queries.length + 2; // fetch a few extras to handle dupes
        logger.info("Expanding keyword via LLM", { keyword, llmNeeded });
        const llmTerms = await expandKeywordWithLLM(keyword, llmNeeded);
        const existing = new Set([lower, ...builtIn.map((s) => s.toLowerCase())]);
        for (const term of llmTerms) {
            if (queries.length >= maxResults) break;
            if (!existing.has(term.toLowerCase())) {
                queries.push({ keyword: term, city });
                existing.add(term.toLowerCase());
            }
        }
    }

    // Final pad: try nearby cities with original keyword
    if (queries.length < maxResults && city) {
        const nearbyCities: Record<string, string[]> = {
            København:  ["Frederiksberg", "Brøndby", "Glostrup", "Hvidovre"],
            Aarhus:     ["Randers", "Silkeborg", "Skanderborg", "Horsens"],
            Odense:     ["Svendborg", "Nyborg", "Middelfart", "Assens"],
            Aalborg:    ["Nørresundby", "Brønderslev", "Hjørring", "Frederikshavn"],
            Vejle:      ["Kolding", "Fredericia", "Billund", "Give"],
        };
        const nearby = nearbyCities[city] ?? [];
        for (const nc of nearby.slice(0, maxResults - queries.length)) {
            queries.push({ keyword, city: nc });
        }
    }

    return queries.slice(0, maxResults);
}

// ─── Main search orchestrator ─────────────────────────────────────────────────

async function searchCVR(keyword: string, city?: string, maxResults = 5, enrichWebsite = true): Promise<CvrLead[]> {
    const variations = await buildKeywordVariations(keyword, city, maxResults * 2);

    // Fire all queries in parallel
    const rawResults = await Promise.all(variations.map((v) => queryCVR(v.keyword, v.city)));

    // Deduplicate by CVR number
    const seen = new Set<string>();
    const leads: CvrLead[] = [];
    for (const lead of rawResults) {
        if (!lead) continue;
        if (seen.has(lead.cvr)) continue;
        seen.add(lead.cvr);
        leads.push(lead);
        if (leads.length >= maxResults) break;
    }

    // Enrich missing websites via Google search, then scrape contact info (in parallel)
    if (enrichWebsite) {
        await Promise.all(
            leads.map(async (lead) => {
                // Step 1: find website if CVR didn't provide one
                if (!lead.website && lead.name) {
                    logger.info("Enriching website via Google search", { name: lead.name, city: lead.city });
                    const found = await findWebsiteViaGoogle(lead.name, lead.city);
                    if (found) {
                        lead.website = found;
                        lead.website_source = "google";
                        if (lead.status === "incomplete") lead.status = "ok";
                    }
                }

                // Step 2: if we have a website but missing phone or email, scrape the contact page
                if (lead.website && (!lead.phone || !lead.email)) {
                    logger.info("Scraping contact info from website", { name: lead.name, website: lead.website });
                    const contact = await scrapeContactFromWebsite(lead.website);
                    if (!lead.phone && contact.phone) lead.phone = contact.phone;
                    if (!lead.email && contact.email) lead.email = contact.email;
                    // Upgrade status now that we have more data
                    if ((lead.phone || lead.email) && lead.status === "incomplete") lead.status = "ok";
                }
            })
        );
    }

    return leads;
}

// ─── Tool: cvr_search_leads ───────────────────────────────────────────────────

const cvrSearchLeadsTool: ToolDefinition = {
    name: "cvr_search_leads",
    description:
        "Search the Danish CVR business registry for local business leads. " +
        "Returns owner contact info (name, email, phone, CVR number) from the registry. " +
        "When CVR has no website listed, automatically falls back to Google search " +
        "to find the business website so it can be audited. " +
        "Makes parallel queries with keyword synonyms to return multiple leads (not just 1). " +
        "Use this as the first step in the lead generation pipeline.",
    inputSchema: {
        type: "object",
        properties: {
            keyword: {
                type: "string",
                description: "Business type to search for (e.g. 'restaurant', 'tømrer', 'consultant', 'frisør'). Also accepted as 'query' or 'search'.",
            },
            query: {
                type: "string",
                description: "Alias for 'keyword'. Use either one.",
            },
            city: {
                type: "string",
                description: "Danish city (e.g. 'Aalborg', 'Aarhus', 'København', 'Odense')",
            },
            max_results: {
                type: "number",
                description: "Max leads to return (default: 5, max: 15)",
            },
            enrich_website: {
                type: "boolean",
                description: "If true (default), search Google to find website for leads that have none in CVR",
            },
        },
        // No required fields — we handle missing gracefully
    },
    async execute(input) {
        // Accept keyword, query, or search — whichever the LLM uses
        const keyword = (
            (input.keyword as string | undefined) ??
            (input.query   as string | undefined) ??
            (input.search  as string | undefined) ??
            ""
        ).trim();

        if (!keyword) {
            return JSON.stringify({ error: "Please provide a keyword (e.g. 'restaurant', 'tømrer', 'consultant')" });
        }

        const city          = (input.city as string | undefined)?.trim() || undefined;
        const maxResults    = Math.min((input.max_results as number) || 5, 15);
        const enrichWebsite = (input.enrich_website as boolean) ?? true;

        try {
            logger.info("CVR search starting", { keyword, city, maxResults, enrichWebsite });
            const leads = await searchCVR(keyword, city, maxResults, enrichWebsite);

            const okCount         = leads.filter((l) => l.status === "ok").length;
            const incompleteCount = leads.filter((l) => l.status === "incomplete").length;
            const googleEnriched  = leads.filter((l) => l.website_source === "google").length;

            logger.info("CVR search complete", { keyword, city, total: leads.length, ok: okCount, googleEnriched });

            return JSON.stringify({
                keyword,
                city: city ?? null,
                total_found: leads.length,
                actionable: okCount,
                incomplete: incompleteCount,
                google_enriched: googleEnriched,
                note: googleEnriched > 0
                    ? `${googleEnriched} website(s) found via Google (not in CVR registry)`
                    : undefined,
                leads,
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger.error("CVR search failed", { keyword, error: msg });
            return JSON.stringify({ error: `CVR search failed: ${msg}` });
        }
    },
};

export const leadsTools: ToolDefinition[] = [cvrSearchLeadsTool];
