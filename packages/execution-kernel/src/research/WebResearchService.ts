import crypto from "node:crypto";
import mongoose from "mongoose";
import { WebSearchCache } from "../server/db/models/WebSearchCache";

export type WebResearchCoverageStatus =
  | "VERIFIED_WEB"
  | "INSUFFICIENT_EVIDENCE"
  | "SEARCH_UNAVAILABLE";

export interface WebResearchSource {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
}

export interface WebResearchResult {
  query: string;
  providerUsed: string;
  fromCache: boolean;
  coverageStatus: WebResearchCoverageStatus;
  summary?: string;
  sources: WebResearchSource[];
  retrievedAt: string;
  note?: string;
}

interface SearchOptions {
  maxResults?: number;
  freshness?: "evergreen" | "live";
}

const EVERGREEN_TTL_MS = 24 * 60 * 60 * 1000;
const LIVE_TTL_MS = 15 * 60 * 1000;
const MEMORY_CACHE_LIMIT = 500;
const PROVIDER_TIMEOUT_MS = 8500;
const DEFAULT_DAILY_LIMIT = 30;

function sanitizeText(raw: unknown, maxLen = 450): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function sanitizeUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeQuery(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function hashQuery(normalized: string): string {
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

function isLiveQuery(normalized: string): boolean {
  return /\b(today|now|current|latest|recent|news|price|weather|stock|score|2026|2027|release date|version)\b/.test(
    normalized
  );
}

/**
 * WebResearchService (Option E: Hybrid Multi-Tier Cascade + L1 Cache + Quota Guard)
 *
 * Always-on platform web research engine for Aven. Requires zero user API keys.
 * Cascade order (tries every configured provider with timeout):
 *   1. Tavily (TAVILY_API_KEY)
 *   2. Brave Search (BRAVE_SEARCH_API_KEY)
 *   3. Serper (SERPER_API_KEY)
 *   4. Gemini Google Search Grounding (GEMINI_API_KEY)
 *   5. Optional self-hosted SearXNG (SEARXNG_BASE_URL)
 */
export class WebResearchService {
  private static instance: WebResearchService;
  private memCache = new Map<string, { result: WebResearchResult; expiresAt: number }>();
  private userQuota = new Map<string, { day: string; count: number }>();

  static getInstance(): WebResearchService {
    if (!WebResearchService.instance) {
      WebResearchService.instance = new WebResearchService();
    }
    return WebResearchService.instance;
  }

  private getDailyLimit(): number {
    const envVal = Number(process.env.WEB_SEARCH_DAILY_LIMIT_PER_USER);
    return Number.isFinite(envVal) && envVal > 0 ? Math.floor(envVal) : DEFAULT_DAILY_LIMIT;
  }

  private checkAndIncrementQuota(userId: string): boolean {
    const day = new Date().toISOString().slice(0, 10);
    const key = String(userId || "anon");
    const entry = this.userQuota.get(key);
    if (!entry || entry.day !== day) {
      this.userQuota.set(key, { day, count: 1 });
      return true;
    }
    if (entry.count >= this.getDailyLimit()) {
      return false;
    }
    entry.count += 1;
    return true;
  }

  private setMemCache(queryHash: string, result: WebResearchResult, ttlMs: number): void {
    if (this.memCache.size >= MEMORY_CACHE_LIMIT) {
      const oldest = this.memCache.keys().next().value;
      if (oldest) this.memCache.delete(oldest);
    }
    this.memCache.set(queryHash, { result, expiresAt: Date.now() + ttlMs });
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PROVIDER_TIMEOUT_MS);
    try {
      return await fetch(url, { ...init, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async search(
    userId: string,
    rawQuery: string,
    options?: SearchOptions
  ): Promise<WebResearchResult> {
    const query = sanitizeText(rawQuery, 300);
    const retrievedAt = new Date().toISOString();

    if (!query || query.length < 2) {
      return {
        query,
        providerUsed: "none",
        fromCache: false,
        coverageStatus: "INSUFFICIENT_EVIDENCE",
        sources: [],
        retrievedAt,
        note: "Search query was too short or empty.",
      };
    }

    const normalized = normalizeQuery(query);
    const qHash = hashQuery(normalized);
    const intentType: "evergreen" | "live" =
      options?.freshness || (isLiveQuery(normalized) ? "live" : "evergreen");
    const ttlMs = intentType === "live" ? LIVE_TTL_MS : EVERGREEN_TTL_MS;
    const maxResults = Math.max(1, Math.min(8, options?.maxResults ?? 5));

    // 1. In-memory L1 cache check
    const memHit = this.memCache.get(qHash);
    if (memHit && memHit.expiresAt > Date.now()) {
      return { ...memHit.result, fromCache: true };
    }

    // 2. MongoDB L1 shared cross-tenant cache check
    if (mongoose.connection?.readyState === 1) {
      try {
        const dbHit: any = await WebSearchCache.findOne({
          queryHash: qHash,
          expiresAt: { $gt: new Date() },
        }).lean();
        if (dbHit) {
          const cached: WebResearchResult = {
            query,
            providerUsed: dbHit.providerUsed,
            fromCache: true,
            coverageStatus: dbHit.coverageStatus || "VERIFIED_WEB",
            summary: dbHit.summary || undefined,
            sources: Array.isArray(dbHit.sources) ? dbHit.sources.slice(0, maxResults) : [],
            retrievedAt: dbHit.fetchedAt ? new Date(dbHit.fetchedAt).toISOString() : retrievedAt,
          };
          this.setMemCache(qHash, cached, ttlMs);
          return cached;
        }
      } catch {
        // Non-fatal cache miss
      }
    }

    // 3. Per-user daily quota guard (cache hits bypass quota)
    if (!this.checkAndIncrementQuota(userId)) {
      return {
        query,
        providerUsed: "quota_guard",
        fromCache: false,
        coverageStatus: "SEARCH_UNAVAILABLE",
        sources: [],
        retrievedAt,
        note: "Daily web search quota reached for this account.",
      };
    }

    // 4. Provider Cascade
    const providers: Array<{
      name: string;
      enabled: () => boolean;
      run: () => Promise<{ summary?: string; sources: WebResearchSource[] }>;
    }> = [
      {
        name: "tavily",
        enabled: () => Boolean(process.env.TAVILY_API_KEY && process.env.TAVILY_API_KEY !== "mock"),
        run: () => this.searchTavily(query, maxResults),
      },
      {
        name: "brave_search",
        enabled: () =>
          Boolean(process.env.BRAVE_SEARCH_API_KEY && process.env.BRAVE_SEARCH_API_KEY !== "mock"),
        run: () => this.searchBrave(query, maxResults),
      },
      {
        name: "serper",
        enabled: () => Boolean(process.env.SERPER_API_KEY && process.env.SERPER_API_KEY !== "mock"),
        run: () => this.searchSerper(query, maxResults),
      },
      {
        name: "gemini_grounding",
        enabled: () =>
          Boolean(
            process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "mock_key_for_dev"
          ),
        run: () => this.searchGeminiGrounding(query, maxResults),
      },
      {
        name: "searxng",
        enabled: () => Boolean(process.env.SEARXNG_BASE_URL),
        run: () => this.searchSearXNG(query, maxResults),
      },
      {
        name: "duckduckgo_wiki",
        enabled: () => true,
        run: () => this.searchDuckDuckGoOrWiki(query, maxResults),
      },
    ];

    const configured = providers.filter((p) => p.enabled());
    if (configured.length === 0) {
      return {
        query,
        providerUsed: "none",
        fromCache: false,
        coverageStatus: "SEARCH_UNAVAILABLE",
        sources: [],
        retrievedAt,
        note: "No web search provider credentials are currently configured on the server.",
      };
    }

    for (const provider of configured) {
      try {
        const out = await provider.run();
        const coverageStatus: WebResearchCoverageStatus =
          out.sources.length > 0 || (out.summary && out.summary.length >= 40)
            ? "VERIFIED_WEB"
            : "INSUFFICIENT_EVIDENCE";

        const finalResult: WebResearchResult = {
          query,
          providerUsed: provider.name,
          fromCache: false,
          coverageStatus,
          summary: out.summary ? sanitizeText(out.summary, 1400) : undefined,
          sources: out.sources.slice(0, maxResults),
          retrievedAt,
        };

        if (coverageStatus === "VERIFIED_WEB") {
          this.setMemCache(qHash, finalResult, ttlMs);
          if (mongoose.connection?.readyState === 1) {
            void WebSearchCache.findOneAndUpdate(
              { queryHash: qHash },
              {
                $set: {
                  normalizedQuery: normalized,
                  intentType,
                  providerUsed: finalResult.providerUsed,
                  coverageStatus: finalResult.coverageStatus,
                  summary: finalResult.summary,
                  sources: finalResult.sources,
                  fetchedAt: new Date(),
                  expiresAt: new Date(Date.now() + ttlMs),
                },
              },
              { upsert: true }
            ).catch(() => {});
          }
        }

        return finalResult;
      } catch (err: any) {
        console.warn(`[WebResearchService] ${provider.name} failed:`, err?.message || err);
      }
    }

    return {
      query,
      providerUsed: "cascade_exhausted",
      fromCache: false,
      coverageStatus: "SEARCH_UNAVAILABLE",
      sources: [],
      retrievedAt,
      note: "All configured search providers were temporarily unavailable.",
    };
  }

  private async searchTavily(
    query: string,
    maxResults: number
  ): Promise<{ summary?: string; sources: WebResearchSource[] }> {
    const res = await this.fetchWithTimeout("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: process.env.TAVILY_API_KEY,
        query,
        search_depth: "basic",
        include_answer: true,
        max_results: maxResults,
      }),
    });
    if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
    const data: any = await res.json();
    const sources: WebResearchSource[] = (Array.isArray(data?.results) ? data.results : [])
      .map((r: any) => {
        const url = sanitizeUrl(r?.url);
        if (!url) return null;
        return {
          title: sanitizeText(r?.title || url, 140),
          url,
          snippet: sanitizeText(r?.content || r?.snippet, 450),
          publishedDate: typeof r?.published_date === "string" ? r.published_date : undefined,
        };
      })
      .filter(Boolean) as WebResearchSource[];
    return { summary: typeof data?.answer === "string" ? data.answer : undefined, sources };
  }

  private async searchBrave(
    query: string,
    maxResults: number
  ): Promise<{ summary?: string; sources: WebResearchSource[] }> {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`;
    const res = await this.fetchWithTimeout(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": process.env.BRAVE_SEARCH_API_KEY!,
      },
    });
    if (!res.ok) throw new Error(`Brave HTTP ${res.status}`);
    const data: any = await res.json();
    const raw = Array.isArray(data?.web?.results) ? data.web.results : [];
    const sources: WebResearchSource[] = raw
      .map((r: any) => {
        const safeUrl = sanitizeUrl(r?.url);
        if (!safeUrl) return null;
        return {
          title: sanitizeText(r?.title || safeUrl, 140),
          url: safeUrl,
          snippet: sanitizeText(r?.description, 450),
          publishedDate: typeof r?.age === "string" ? r.age : undefined,
        };
      })
      .filter(Boolean) as WebResearchSource[];
    return { sources };
  }

  private async searchSerper(
    query: string,
    maxResults: number
  ): Promise<{ summary?: string; sources: WebResearchSource[] }> {
    const res = await this.fetchWithTimeout("https://google.serper.dev/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-KEY": process.env.SERPER_API_KEY!,
      },
      body: JSON.stringify({ q: query, num: maxResults }),
    });
    if (!res.ok) throw new Error(`Serper HTTP ${res.status}`);
    const data: any = await res.json();
    const raw = Array.isArray(data?.organic) ? data.organic : [];
    const sources: WebResearchSource[] = raw
      .map((r: any) => {
        const safeUrl = sanitizeUrl(r?.link);
        if (!safeUrl) return null;
        return {
          title: sanitizeText(r?.title || safeUrl, 140),
          url: safeUrl,
          snippet: sanitizeText(r?.snippet, 450),
          publishedDate: typeof r?.date === "string" ? r.date : undefined,
        };
      })
      .filter(Boolean) as WebResearchSource[];
    const answerBox = data?.answerBox?.answer || data?.answerBox?.snippet;
    return { summary: typeof answerBox === "string" ? answerBox : undefined, sources };
  }

  private async searchGeminiGrounding(
    query: string,
    maxResults: number
  ): Promise<{ summary?: string; sources: WebResearchSource[] }> {
    const apiKey = process.env.GEMINI_API_KEY!;
    const models = [
      process.env.GEMINI_SEARCH_MODEL,
      "gemini-3.5-flash",
      "gemini-3.8-flash",
    ].filter((m): m is string => Boolean(m && m.trim()));

    let lastErr: Error | null = null;
    for (const model of models) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await this.fetchWithTimeout(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: `Search the web and provide a concise, factual summary (max 150 words) with key verified facts for: "${query}". Do not speculate or fabricate.`,
                  },
                ],
              },
            ],
            tools: [{ google_search: {} }],
          }),
        });
        if (!res.ok) {
          lastErr = new Error(`Gemini Grounding (${model}) HTTP ${res.status}`);
          continue;
        }
        const data: any = await res.json();
        const candidate = data?.candidates?.[0];
        const summaryText = (candidate?.content?.parts || [])
          .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
          .join(" ")
          .trim();

        const chunks: any[] = candidate?.groundingMetadata?.groundingChunks || [];
        const seen = new Set<string>();
        const sources: WebResearchSource[] = [];
        for (const chunk of chunks) {
          const uri = sanitizeUrl(chunk?.web?.uri);
          if (!uri || seen.has(uri)) continue;
          seen.add(uri);
          sources.push({
            title: sanitizeText(chunk?.web?.title || uri, 140),
            url: uri,
            snippet: "",
          });
          if (sources.length >= maxResults) break;
        }

        return { summary: summaryText || undefined, sources };
      } catch (err: any) {
        lastErr = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw lastErr || new Error("Gemini Grounding failed across all models");
  }

  private async searchDuckDuckGoOrWiki(
    query: string,
    maxResults: number
  ): Promise<{ summary?: string; sources: WebResearchSource[] }> {
    const sources: WebResearchSource[] = [];

    // 1. DuckDuckGo HTML Lite (zero API key, zero billing)
    try {
      const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const res = await this.fetchWithTimeout(ddgUrl, {
        method: "GET",
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Accept: "text/html",
        },
      });
      if (res.ok) {
        const html = await res.text();
        const anchorRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        const snippetRe = /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
        const snippets: string[] = [];
        let sm: RegExpExecArray | null;
        while ((sm = snippetRe.exec(html)) !== null) {
          snippets.push(sanitizeText(sm[1], 400));
        }

        let m: RegExpExecArray | null;
        let idx = 0;
        while ((m = anchorRe.exec(html)) !== null && sources.length < maxResults) {
          let href = m[1] || "";
          if (href.includes("uddg=")) {
            try {
              const u = new URL(href.startsWith("//") ? `https:${href}` : href);
              const target = u.searchParams.get("uddg");
              if (target) href = decodeURIComponent(target);
            } catch {
              // Keep href as-is
            }
          }
          const safeUrl = sanitizeUrl(href);
          const title = sanitizeText(m[2], 140);
          if (safeUrl && title) {
            sources.push({
              title,
              url: safeUrl,
              snippet: snippets[idx] || "",
            });
          }
          idx++;
        }
      }
    } catch {
      // Fall through to Wikipedia
    }

    if (sources.length > 0) {
      return { sources };
    }

    // 2. Wikipedia Search API fallback for evergreen concepts
    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&utf8=1&srlimit=${maxResults}`;
    const wikiRes = await this.fetchWithTimeout(wikiUrl, {
      method: "GET",
      headers: { "User-Agent": "LifeOS-WebResearch/1.0" },
    });
    if (!wikiRes.ok) {
      throw new Error(`Wikipedia HTTP ${wikiRes.status}`);
    }
    const wikiData: any = await wikiRes.json();
    const hits: any[] = Array.isArray(wikiData?.query?.search) ? wikiData.query.search : [];
    for (const h of hits) {
      const title = sanitizeText(h?.title, 140);
      if (!title) continue;
      sources.push({
        title,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
        snippet: sanitizeText(h?.snippet, 400),
      });
      if (sources.length >= maxResults) break;
    }
    return { sources };
  }

  private async searchSearXNG(
    query: string,
    maxResults: number
  ): Promise<{ summary?: string; sources: WebResearchSource[] }> {
    const base = String(process.env.SEARXNG_BASE_URL || "").replace(/\/+$/, "");
    const url = `${base}/search?q=${encodeURIComponent(query)}&format=json`;
    const res = await this.fetchWithTimeout(url, { method: "GET" });
    if (!res.ok) throw new Error(`SearXNG HTTP ${res.status}`);
    const data: any = await res.json();
    const raw = Array.isArray(data?.results) ? data.results : [];
    const sources: WebResearchSource[] = raw
      .slice(0, maxResults)
      .map((r: any) => {
        const safeUrl = sanitizeUrl(r?.url);
        if (!safeUrl) return null;
        return {
          title: sanitizeText(r?.title || safeUrl, 140),
          url: safeUrl,
          snippet: sanitizeText(r?.content, 450),
        };
      })
      .filter(Boolean) as WebResearchSource[];
    return { sources };
  }
}
