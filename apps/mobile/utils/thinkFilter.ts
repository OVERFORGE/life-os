/**
 * Stateful streaming <think>...</think> reasoning block filter.
 * Prevents partial reasoning tags or internal chain-of-thought content from flashing
 * in chat bubbles or entering voice TTS playback across arbitrary SSE token boundaries.
 */

const OPEN_TAG = '<think>';
const CLOSE_TAG = '</think>';

export function stripThinkTags(input: string): string {
  if (!input) return '';
  let result = input.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const danglingOpen = result.toLowerCase().indexOf(OPEN_TAG);
  if (danglingOpen !== -1) {
    result = result.slice(0, danglingOpen);
  }
  return result.trim();
}

function getPartialSuffixLength(text: string, tag: string): number {
  const lower = text.toLowerCase();
  const maxCheck = Math.min(text.length, tag.length - 1);
  for (let len = maxCheck; len >= 1; len--) {
    if (lower.endsWith(tag.slice(0, len))) {
      return len;
    }
  }
  return 0;
}

export interface StreamingThinkFilter {
  push: (chunk: string) => string;
  flush: () => string;
}

export function createStreamingThinkFilter(): StreamingThinkFilter {
  let inThink = false;
  let pending = '';

  return {
    push(chunk: string): string {
      if (!chunk) return '';
      pending += chunk;
      let output = '';

      while (pending.length > 0) {
        const lower = pending.toLowerCase();
        if (inThink) {
          const closeIdx = lower.indexOf(CLOSE_TAG);
          if (closeIdx !== -1) {
            pending = pending.slice(closeIdx + CLOSE_TAG.length);
            inThink = false;
            continue;
          }
          const keep = getPartialSuffixLength(pending, CLOSE_TAG);
          pending = keep > 0 ? pending.slice(pending.length - keep) : '';
          break;
        } else {
          const openIdx = lower.indexOf(OPEN_TAG);
          if (openIdx !== -1) {
            output += pending.slice(0, openIdx);
            pending = pending.slice(openIdx + OPEN_TAG.length);
            inThink = true;
            continue;
          }
          const keep = getPartialSuffixLength(pending, OPEN_TAG);
          const safeLen = pending.length - keep;
          if (safeLen > 0) {
            output += pending.slice(0, safeLen);
            pending = pending.slice(safeLen);
          }
          break;
        }
      }

      return output;
    },

    flush(): string {
      if (inThink) {
        pending = '';
        return '';
      }
      const remaining = pending;
      pending = '';
      return remaining;
    },
  };
}
