/**
 * timeUtils.ts
 * Deterministic rules for handling dates, cutoffs, and parsing within LifeOS.
 */

/**
 * Returns today's active date (YYYY-MM-DD), considering a configurable rollover hour.
 * If rolloverHour=4, any time before 4 AM is still considered "yesterday".
 */
export function getActiveDate(timezone?: string, rolloverHour: number = 4, referenceTime?: number | Date): string {
    const now = referenceTime ? new Date(referenceTime) : new Date();
    
    const formatterOptions: Intl.DateTimeFormatOptions = { 
        timeZone: timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: 'numeric', hour12: false
    };

    const formatter = new Intl.DateTimeFormat('en-CA', formatterOptions);
    const parts = formatter.formatToParts(now);
    
    let year = "1970", month = "01", day = "01", hour = 0;
    for (const part of parts) {
        if (part.type === 'year') year = part.value;
        if (part.type === 'month') month = part.value;
        if (part.type === 'day') day = part.value;
        if (part.type === 'hour') hour = parseInt(part.value, 10);
    }

    // Apply configurable rollover cutoff (hours before rolloverHour belong to yesterday)
    let activeDateStr = `${year}-${month}-${day}`;
    if (hour < rolloverHour) {
        const offsetDate = new Date(`${activeDateStr}T12:00:00Z`);
        offsetDate.setUTCDate(offsetDate.getUTCDate() - 1);
        activeDateStr = offsetDate.toISOString().split("T")[0];
    }
    
    return activeDateStr;
}

/**
 * Parses a local date and time string into a UTC Date object
 * taking into account the specific timezone.
 */
export function parseLocalToUTC(dateStr: string, timeStr: string, timezone: string | undefined): Date {
    const tz = timezone || "UTC";
    const targetLocalStr = `${dateStr}T${timeStr}:00`;
    
    try {
      const resolveOffset = (utcProbe: Date): string | null => {
        const formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          timeZoneName: "longOffset",
        });
        const parts = formatter.formatToParts(utcProbe);
        const offsetPart = parts.find((p) => p.type === "timeZoneName")?.value;
        if (!offsetPart) return null;
        let offset = offsetPart.replace("GMT", "");
        if (offset === "UTC" || offset === "") offset = "+00:00";
        return offset;
      };

      const firstOffset = resolveOffset(new Date(targetLocalStr + "Z"));
      if (firstOffset) {
        const firstDate = new Date(`${targetLocalStr}${firstOffset}`);
        if (!isNaN(firstDate.getTime())) {
          // Second-pass probe at the estimated local instant for DST boundary accuracy
          const secondOffset = resolveOffset(firstDate);
          if (secondOffset && secondOffset !== firstOffset) {
            const refined = new Date(`${targetLocalStr}${secondOffset}`);
            if (!isNaN(refined.getTime())) return refined;
          }
          return firstDate;
        }
      }

      return new Date(targetLocalStr);
    } catch (e: any) {
      console.error(`[TIME UTILS] Exception in parseLocalToUTC: ${e.message} for ${dateStr} ${timeStr} ${timezone}`);
      return new Date(targetLocalStr);
    }
}

/**
 * Parses user input like "11:30pm", "7:00am", "11pm" to a continuous hour 0-24
 */
export function parseTimeString(timeStr: string): number | null {
    if (!timeStr) return null;
    const clean = timeStr.toLowerCase().replace(/\s/g, "");
    const match = clean.match(/^(\d{1,2})(?::(\d{2}))?(am|pm)?$/);
    if (!match) return null;

    let hour = parseInt(match[1] || "0", 10);
    const minute = parseInt(match[2] || "0", 10);
    const ampm = match[3];

    if (ampm === "pm" && hour < 12) hour += 12;
    if (ampm === "am" && hour === 12) hour = 0;

    return hour + (minute / 60);
}

/**
 * Compute total sleep delta handling midnight barrier
 */
export function computeSleepDelta(sleepStr: string, wakeStr: string): number | null {
    const s = parseTimeString(sleepStr);
    const w = parseTimeString(wakeStr);

    if (s === null || w === null) return null;

    if (w >= s) {
        // e.g. sleep 1am -> wake 8am => 7 hours
        return w - s;
    } else {
        // e.g. sleep 11pm (23) -> wake 7am (7) => 24 - 23 + 7 = 8 hours
        return (24 - s) + w;
    }
}

/**
 * Checks if current time is past a certain threshold (e.g. 21.0 = 9PM)
 */
export function isPastHour(timezone: string | undefined, targetHour: number): boolean {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
        hour: 'numeric',
        minute: 'numeric',
        hour12: false
    });
    
    const parts = formatter.formatToParts(now);
    let hour = 0, minute = 0;
    for (const part of parts) {
        if (part.type === 'hour') hour = parseInt(part.value, 10);
        if (part.type === 'minute') minute = parseInt(part.value, 10);
    }

    // Adjust hour logic: 24 -> 0
    if (hour === 24) hour = 0;
    const currentFraction = hour + (minute / 60);

    return currentFraction >= targetHour;
}

/**
 * Resolves a relative time expression like "in one hour", "in 30 minutes", "tomorrow at 3pm",
 * or an explicit HH:MM on a given dueDate, to an absolute ISO 8601 Date string.
 * Returns null if the expression cannot be parsed.
 * 
 * @param expr - The natural language expression (e.g. "in 2 hours", "at 14:00", "in 30 minutes")
 * @param dueDate - The task's due date (YYYY-MM-DD) used as the base date for time-of-day expressions like "at 3pm"
 * @param timezone - Optional IANA timezone string
 */
export function resolveRelativeReminder(expr: string, dueDate: string, timezone?: string): string | null {
    const now = new Date();
    const lower = expr.toLowerCase().trim();

    // Case 1: "in X minute(s)" / "in X hour(s)"
    const relativeMatch = lower.match(/in\s+(\d+|one|two|three|four|five|ten|fifteen|twenty|thirty|forty|sixty)\s+(minute|hour|min|hr)/);
    if (relativeMatch) {
        const wordMap: Record<string, number> = {
            one: 1, two: 2, three: 3, four: 4, five: 5,
            ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, sixty: 60
        };
        const amount = wordMap[relativeMatch[1]] ?? parseInt(relativeMatch[1]);
        const unit = relativeMatch[2];
        const ms = unit.startsWith('h') ? amount * 60 * 60 * 1000 : amount * 60 * 1000;
        return new Date(now.getTime() + ms).toISOString();
    }

    // Case 2: "HH:MM" or "H:MM" or "Hpm" / "Hat Xpm" on the dueDate
    const timeOnlyMatch = lower.match(/(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
    if (timeOnlyMatch) {
        let h = parseInt(timeOnlyMatch[1]);
        const m = parseInt(timeOnlyMatch[2] || '0');
        const meridiem = timeOnlyMatch[3];
        if (meridiem === 'pm' && h < 12) h += 12;
        if (meridiem === 'am' && h === 12) h = 0;

        // Build a datetime on the dueDate
        const base = new Date(`${dueDate}T00:00:00`);
        base.setHours(h, m, 0, 0);
        return base.toISOString();
    }

    return null;
}
