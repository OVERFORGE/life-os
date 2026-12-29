/**
 * UrlResearchService.ts
 *
 * SSRF-safe read-only webpage & public/connected GitHub repository analyzer.
 * Powers `lifeos.research.fetch_url` so Aven can inspect links, docs, and repos cleanly.
 */

export interface UrlResearchResult {
  url: string;
  kind: "github_repo" | "webpage";
  found: boolean;
  title?: string;
  summary?: string;
  content?: string;
  metadata?: Record<string, any>;
  reason?: string;
  suggestedCheck?: string;
  source: "github_api" | "http_fetch" | "tavily_extract" | "blocked";
}

const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)$/i;

export function normalizeAndValidatePublicUrl(rawUrl: string): {
  valid: boolean;
  url?: URL;
  reason?: string;
} {
  let candidate = String(rawUrl || "").trim();
  if (!candidate) return { valid: false, reason: "Please share a URL to analyze." };
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { valid: false, reason: "That doesn't look like a valid web address." };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { valid: false, reason: "Only http and https links are supported." };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || PRIVATE_HOST_RE.test(host) || host.endsWith(".local") || host.endsWith(".internal")) {
    return { valid: false, reason: "Private or local network URLs cannot be fetched." };
  }

  return { valid: true, url: parsed };
}

function parseGitHubRepoUrl(parsed: URL): { owner: string; repo: string } | null {
  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") return null;
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  if (!owner || !repo) return null;
  return { owner, repo };
}

function stripHtmlToReadableText(html: string): { title: string; description: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : "";

  const descMatch = html.match(
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i
  );
  const description = descMatch ? descMatch[1].trim() : "";

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|br)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    title,
    description,
    text: cleaned.slice(0, 12_000),
  };
}

export class UrlResearchService {
  private static instance: UrlResearchService;

  static getInstance(): UrlResearchService {
    if (!UrlResearchService.instance) {
      UrlResearchService.instance = new UrlResearchService();
    }
    return UrlResearchService.instance;
  }

  async fetchAndAnalyze(
    rawUrl: string,
    opts?: { focus?: string; githubToken?: string }
  ): Promise<UrlResearchResult> {
    const check = normalizeAndValidatePublicUrl(rawUrl);
    if (!check.valid || !check.url) {
      return {
        url: String(rawUrl || ""),
        kind: "webpage",
        found: false,
        reason: check.reason || "Invalid or blocked URL.",
        source: "blocked",
      };
    }

    const parsed = check.url;
    const gh = parseGitHubRepoUrl(parsed);
    if (gh) {
      return await this.analyzeGitHubRepo(gh.owner, gh.repo, parsed.toString(), opts?.githubToken);
    }

    return await this.analyzeWebpage(parsed.toString());
  }

  private async analyzeGitHubRepo(
    owner: string,
    repo: string,
    fullUrl: string,
    githubToken?: string
  ): Promise<UrlResearchResult> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "LifeOS-Aven/1.0",
    };
    const token = githubToken || process.env.GITHUB_TOKEN;
    if (token) headers.Authorization = `Bearer ${token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const repoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
        headers,
        signal: controller.signal,
      });

      if (repoRes.status === 404) {
        return {
          url: fullUrl,
          kind: "github_repo",
          found: false,
          reason: `I couldn't find a public repository at "${owner}/${repo}".`,
          suggestedCheck: "Double-check the spelling of the owner/repo name or whether the repository is private.",
          source: "github_api",
        };
      }

      if (!repoRes.ok) {
        return {
          url: fullUrl,
          kind: "github_repo",
          found: false,
          reason: `GitHub returned status ${repoRes.status} for "${owner}/${repo}".`,
          source: "github_api",
        };
      }

      const repoJson: any = await repoRes.json();
      const [langsRes, contentsRes, readmeRes] = await Promise.all([
        fetch(`https://api.github.com/repos/${owner}/${repo}/languages`, { headers, signal: controller.signal }).catch(() => null),
        fetch(`https://api.github.com/repos/${owner}/${repo}/contents`, { headers, signal: controller.signal }).catch(() => null),
        fetch(`https://api.github.com/repos/${owner}/${repo}/readme`, {
          headers: { ...headers, Accept: "application/vnd.github.raw+json" },
          signal: controller.signal,
        }).catch(() => null),
      ]);

      const languages = langsRes && langsRes.ok ? Object.keys((await langsRes.json()) || {}) : [];
      const topEntries =
        contentsRes && contentsRes.ok
          ? ((await contentsRes.json()) as any[])
              .slice(0, 30)
              .map((e) => `${e.type === "dir" ? "[dir]" : "[file]"} ${e.name}`)
          : [];
      const readmeText =
        readmeRes && readmeRes.ok ? (await readmeRes.text()).slice(0, 8000) : "";

      return {
        url: repoJson.html_url || fullUrl,
        kind: "github_repo",
        found: true,
        title: repoJson.full_name || `${owner}/${repo}`,
        summary: repoJson.description || "",
        content: readmeText,
        metadata: {
          stars: repoJson.stargazers_count ?? 0,
          forks: repoJson.forks_count ?? 0,
          defaultBranch: repoJson.default_branch,
          primaryLanguage: repoJson.language,
          languages,
          topics: repoJson.topics || [],
          updatedAt: repoJson.updated_at,
          topLevelStructure: topEntries,
        },
        source: "github_api",
      };
    } catch (err: any) {
      return {
        url: fullUrl,
        kind: "github_repo",
        found: false,
        reason: err?.name === "AbortError" ? "GitHub request timed out." : "Could not reach GitHub right now.",
        source: "github_api",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async analyzeWebpage(url: string): Promise<UrlResearchResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; LifeOS-Aven/1.0)",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
        },
        redirect: "follow",
        signal: controller.signal,
      });

      if (res.ok) {
        const html = (await res.text()).slice(0, 1_500_000);
        const extracted = stripHtmlToReadableText(html);
        if (extracted.text.length >= 200) {
          return {
            url,
            kind: "webpage",
            found: true,
            title: extracted.title || url,
            summary: extracted.description,
            content: extracted.text,
            source: "http_fetch",
          };
        }
      }
    } catch {
      // Fall through to Tavily extract when configured
    } finally {
      clearTimeout(timer);
    }

    if (process.env.TAVILY_API_KEY) {
      try {
        const extractRes = await fetch("https://api.tavily.com/extract", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: process.env.TAVILY_API_KEY,
            urls: [url],
          }),
        });
        if (extractRes.ok) {
          const data: any = await extractRes.json();
          const first = Array.isArray(data?.results) ? data.results[0] : null;
          if (first?.raw_content) {
            return {
              url,
              kind: "webpage",
              found: true,
              title: first.title || url,
              content: String(first.raw_content).slice(0, 12_000),
              source: "tavily_extract",
            };
          }
        }
      } catch {
        // Fall through to clean not-found response
      }
    }

    return {
      url,
      kind: "webpage",
      found: false,
      reason: `I couldn't read content from "${url}" right now. The site may require a login or block automated reading.`,
      source: "http_fetch",
    };
  }
}

