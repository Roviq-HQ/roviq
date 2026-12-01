/** Percent of a sender's daily limit at which the platform is told (ROV-331). */
export const USAGE_LEVELS = [50, 60, 70, 80, 90, 100] as const;

export const HIGHEST_LEVEL = 100;

/** A level and the lower ones it covers, lowest first. */
export function levelsUpTo(threshold: number): number[] {
  return USAGE_LEVELS.filter((level) => level <= threshold);
}

/** Every level `sent` messages reach, lowest first. */
export function reachedLevels(sent: number, cap: number): number[] {
  return USAGE_LEVELS.filter((level) => sent * 100 >= level * cap);
}

/** The calendar day in India: a level is reported once on it. */
export function usageDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
