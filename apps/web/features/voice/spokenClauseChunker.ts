/**
 * Spoken Clause Chunker & Speech Sanitizer
 *
 * Optimizes Time-To-First-Audio (TTFA) for streaming voice pipelines:
 * - First chunk flushes at the earliest natural clause boundary (. ! ? : ; — \n, or comma after >= 32 chars)
 *   so audio starts in ~400ms instead of waiting for a 25-word sentence.
 * - Subsequent chunks flush on complete sentence/line boundaries with a 140-char comma/space safety break
 *   so prosody stays smooth and gapless.
 */

export function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<planning>[\s\S]*?<\/planning>/gi, "")
    .replace(/<dialogue_status>[\s\S]*?<\/dialogue_status>/gi, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\be\.g\.,?\s*/gi, "for example, ")
    .replace(/\bi\.e\.,?\s*/gi, "that is, ")
    .replace(/\betc\.\s*/gi, "and so on. ")
    .replace(/\bvs\.\s*/gi, "versus ")
    .replace(/\|[\s\-:|]+\|/g, " ")
    .replace(/\|/g, ", ")
    .replace(/^[-=*]{3,}\s*$/gm, "")
    .replace(/^[\s*\-•]+\s*/gm, "")
    .replace(/[*#_~>]/g, "")
    .replace(/["""]/g, "")
    .replace(/\(([^)]+)\)/g, ", $1, ")
    .replace(/,\s*,+/g, ",")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractSpokenClauses(
  rawBuffer: string,
  isFirstChunk: boolean
): { clauses: string[]; remainder: string } {
  const normalized = rawBuffer
    .replace(/\be\.g\.,?\s*/gi, "for example, ")
    .replace(/\bi\.e\.,?\s*/gi, "that is, ")
    .replace(/\betc\.\s*/gi, "and so on. ")
    .replace(/\bvs\.\s*/gi, "versus ");

  const clauses: string[] = [];
  let working = normalized;

  // Fast first-clause flush so TTS begins speaking immediately on the opening clause
  if (isFirstChunk) {
    const firstClauseMatch = working.match(
      /^(.{12,}?(?:[.!?]+(?=\s|$)|(?<!\d)[:;—](?=\s)|\n+))([\s\S]*)$/
    );
    if (firstClauseMatch) {
      const c = firstClauseMatch[1].trim();
      if (c.length > 0) clauses.push(c);
      working = firstClauseMatch[2];
    } else if (working.length >= 36) {
      const commaIdx = working.indexOf(",", 24);
      if (commaIdx !== -1 && commaIdx <= 90) {
        const c = working.slice(0, commaIdx + 1).trim();
        if (c.length > 0) clauses.push(c);
        working = working.slice(commaIdx + 1);
      }
    }
  }

  // Extract complete sentences or newline-delimited items from remaining buffer
  const sentenceRegex = /([^.!?\n]{3,}[.!?]+(?:\s+|$)|[^\n]{8,}\n+)/g;
  let match: RegExpExecArray | null;
  let lastIdx = 0;

  while ((match = sentenceRegex.exec(working)) !== null) {
    const s = match[1].trim();
    if (s.length > 0) {
      clauses.push(s);
    }
    lastIdx = sentenceRegex.lastIndex;
  }

  let remainder = lastIdx > 0 ? working.slice(lastIdx) : working;

  // Safety break so a long unpunctuated clause never stalls TTS
  if (remainder.length > 140) {
    const splitIdx = Math.max(remainder.lastIndexOf(",", 140), remainder.lastIndexOf(" ", 140));
    if (splitIdx > 20) {
      const chunk = remainder.slice(0, splitIdx).trim();
      if (chunk.length > 0) {
        clauses.push(chunk + ".");
      }
      remainder = remainder.slice(splitIdx + 1);
    }
  }

  return { clauses, remainder };
}
