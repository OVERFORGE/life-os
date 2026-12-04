export interface SecretScrubResult {
  scrubbed: string;
  redactedCount: number;
  detectedKinds: string[];
}

function luhnCheck(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

const SCRUB_PATTERNS: Array<{ kind: string; pattern: RegExp; replacement: string }> = [
  {
    kind: "PEM_PRIVATE_KEY",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED_PEM_PRIVATE_KEY]",
  },
  {
    kind: "API_KEY",
    pattern:
      /\b(?:gsk_[A-Za-z0-9_-]{12,}|sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16})\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    kind: "BEARER_TOKEN",
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
    replacement: "Bearer [REDACTED_BEARER_TOKEN]",
  },
  {
    kind: "CREDENTIAL_ASSIGNMENT",
    pattern:
      /\b(password|passwd|secret|api_key|apikey|access_token|private_key)\b(\s*[:=]\s*)(?:"[^"\n]+"|'[^'\n]+'|[^\s,;]+)/gi,
    replacement: "$1$2[REDACTED_CREDENTIAL]",
  },
  {
    kind: "SSN",
    pattern: /\b\d{3}-\d{2}-\d{4}\b/g,
    replacement: "[REDACTED_SSN]",
  },
];

const CANDIDATE_CARD_PATTERN = /\b(?:\d[ -]*?){13,19}\b/g;

/**
 * Deterministically redacts API keys, bearer tokens, PEM keys, credential assignments,
 * SSNs, and Luhn-valid payment card numbers prior to cloud LLM egress or DB storage.
 */
export function scrubSecrets(text: string): SecretScrubResult {
  if (!text) {
    return { scrubbed: text || "", redactedCount: 0, detectedKinds: [] };
  }

  let current = text;
  let redactedCount = 0;
  const detectedKinds = new Set<string>();

  for (const rule of SCRUB_PATTERNS) {
    rule.pattern.lastIndex = 0;
    const next = current.replace(rule.pattern, (...args) => {
      redactedCount += 1;
      detectedKinds.add(rule.kind);
      if (rule.kind === "CREDENTIAL_ASSIGNMENT") {
        return `${args[1]}${args[2]}[REDACTED_CREDENTIAL]`;
      }
      return rule.replacement;
    });
    current = next;
  }

  CANDIDATE_CARD_PATTERN.lastIndex = 0;
  current = current.replace(CANDIDATE_CARD_PATTERN, (match) => {
    const digits = match.replace(/[ -]/g, "");
    if (digits.length >= 13 && digits.length <= 19 && luhnCheck(digits)) {
      redactedCount += 1;
      detectedKinds.add("CREDIT_CARD");
      return "[REDACTED_CREDIT_CARD]";
    }
    return match;
  });

  return {
    scrubbed: current,
    redactedCount,
    detectedKinds: Array.from(detectedKinds),
  };
}
