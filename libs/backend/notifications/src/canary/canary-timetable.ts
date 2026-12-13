import { Cron } from 'croner';

/** A day of the week, spelled as Temporal's calendar entries spell it. */
export type CanaryDay =
  | 'MONDAY'
  | 'TUESDAY'
  | 'WEDNESDAY'
  | 'THURSDAY'
  | 'FRIDAY'
  | 'SATURDAY'
  | 'SUNDAY';

/** One stretch of the day: runs from `start` to `end` (both included), `everyMinutes` apart. */
export interface CanaryWindow {
  /** Minutes after midnight. */
  start: number;
  end: number;
  everyMinutes: number;
}

/** When the canary runs: its windows on the listed days, in `timeZone`. */
export interface CanaryTimetable {
  windows: readonly CanaryWindow[];
  days: readonly CanaryDay[];
  timeZone: string;
}

export const DEFAULT_CANARY_WINDOWS = '06:30-09:45/15,10:00-15:00/60';
export const DEFAULT_CANARY_DAYS = 'MON,TUE,WED,THU,FRI,SAT';
export const DEFAULT_CANARY_TIME_ZONE = 'Asia/Kolkata';

export const CANARY_WINDOWS_ERROR =
  'NOTIFICATION_CANARY_WINDOWS — comma-separated windows HH:MM-HH:MM/<minutes> in order and not overlapping, e.g. 06:30-09:45/15,10:00-15:00/60';
export const CANARY_DAYS_ERROR =
  'NOTIFICATION_CANARY_DAYS — a comma-separated list of distinct days from MON, TUE, WED, THU, FRI, SAT, SUN';
export const CANARY_TIME_ZONE_ERROR =
  'NOTIFICATION_CANARY_TIME_ZONE — an IANA time zone, e.g. Asia/Kolkata';

const DAY_NAMES = {
  MON: 'MONDAY',
  TUE: 'TUESDAY',
  WED: 'WEDNESDAY',
  THU: 'THURSDAY',
  FRI: 'FRIDAY',
  SAT: 'SATURDAY',
  SUN: 'SUNDAY',
} as const satisfies Record<string, CanaryDay>;
type DayAbbreviation = keyof typeof DAY_NAMES;
const isDayAbbreviation = (value: string): value is DayAbbreviation =>
  Object.keys(DAY_NAMES).includes(value);

const WINDOW = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)\/(\d{1,4})$/;
const MIN_EVERY_MINUTES = 5;

/** Unset: the default windows. Null when the value is not a list of ordered, separate windows. */
export function parseCanaryWindows(value: string | undefined): CanaryWindow[] | null {
  const text = value === undefined || value.trim() === '' ? DEFAULT_CANARY_WINDOWS : value;
  const windows: CanaryWindow[] = [];
  for (const part of text.split(',').map((p) => p.trim())) {
    const match = WINDOW.exec(part);
    if (match === null) return null;
    const [, startH = 0, startM = 0, endH = 0, endM = 0, every = 0] = match.map(Number);
    const window = { start: startH * 60 + startM, end: endH * 60 + endM, everyMinutes: every };
    if (window.end < window.start || window.everyMinutes < MIN_EVERY_MINUTES) return null;
    const previous = windows.at(-1);
    if (previous !== undefined && window.start <= previous.end) return null;
    windows.push(window);
  }
  return windows;
}

/** Unset: Monday to Saturday. Null when the value is not a list of distinct days. */
export function parseCanaryDays(value: string | undefined): CanaryDay[] | null {
  const text = value === undefined || value.trim() === '' ? DEFAULT_CANARY_DAYS : value;
  const parts = text.split(',').map((part) => part.trim().toUpperCase());
  if (new Set(parts).size !== parts.length) return null;
  const days: CanaryDay[] = [];
  for (const part of parts) {
    if (!isDayAbbreviation(part)) return null;
    days.push(DAY_NAMES[part]);
  }
  return days;
}

/** Unset: India time. Null when the runtime does not know the zone. */
export function parseCanaryTimeZone(value: string | undefined): string | null {
  const zone = value === undefined || value.trim() === '' ? DEFAULT_CANARY_TIME_ZONE : value.trim();
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
  } catch {
    return null;
  }
  return zone;
}

/** The three settings, as both apps name them in their environment. */
export interface CanaryTimetableEnv {
  NOTIFICATION_CANARY_WINDOWS?: string;
  NOTIFICATION_CANARY_DAYS?: string;
  NOTIFICATION_CANARY_TIME_ZONE?: string;
}

/** Reads validated settings; throws when a value was not validated. */
export function canaryTimetableOf(env: CanaryTimetableEnv): CanaryTimetable {
  const windows = parseCanaryWindows(env.NOTIFICATION_CANARY_WINDOWS);
  const days = parseCanaryDays(env.NOTIFICATION_CANARY_DAYS);
  const timeZone = parseCanaryTimeZone(env.NOTIFICATION_CANARY_TIME_ZONE);
  if (windows === null || days === null || timeZone === null) {
    throw new Error('NOTIFICATION_CANARY_WINDOWS, _DAYS or _TIME_ZONE was not validated');
  }
  return { windows, days, timeZone };
}

/** One calendar entry: these hours, at these minutes past each of them. */
export interface CanaryHourGroup {
  hours: number[];
  minutes: number[];
}

/** The run times of every window, grouped into hours that share the same minutes. */
export function canaryHourGroups(windows: readonly CanaryWindow[]): CanaryHourGroup[] {
  const minutesByHour = new Map<number, number[]>();
  for (const window of windows) {
    for (let at = window.start; at <= window.end; at += window.everyMinutes) {
      const hour = Math.floor(at / 60);
      minutesByHour.set(hour, [...(minutesByHour.get(hour) ?? []), at % 60]);
    }
  }
  const groups: CanaryHourGroup[] = [];
  for (const [hour, minutes] of [...minutesByHour].sort(([a], [b]) => a - b)) {
    const last = groups.at(-1);
    const lastHour = last?.hours.at(-1);
    if (last !== undefined && lastHour === hour - 1 && same(last.minutes, minutes)) {
      last.hours.push(hour);
    } else {
      groups.push({ hours: [hour], minutes });
    }
  }
  return groups;
}

const same = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

const CRON_DAY: Record<CanaryDay, number> = {
  SUNDAY: 0,
  MONDAY: 1,
  TUESDAY: 2,
  WEDNESDAY: 3,
  THURSDAY: 4,
  FRIDAY: 5,
  SATURDAY: 6,
};

/** The same entries as cron patterns, to find past run times. */
function cronPatterns(timetable: CanaryTimetable): string[] {
  const days = timetable.days.map((day) => CRON_DAY[day]).join(',');
  return canaryHourGroups(timetable.windows).map(
    (group) => `0 ${group.minutes.join(',')} ${group.hours.join(',')} * * ${days}`,
  );
}

/** How long a run may take before its success is expected. */
export const CANARY_RUN_GRACE_MS = 5 * 60 * 1000;

/**
 * The time since which the canary should have succeeded at `now`: the start of the second-latest
 * run that began at least `CANARY_RUN_GRACE_MS` ago. A last success before it means two runs in a
 * row brought none. In a gap (evening, night, a day off) it stays at the day's last runs, so a
 * success from the last working day keeps it quiet. Null when the timetable has no past run.
 */
export function canaryExpectedSince(timetable: CanaryTimetable, now: Date): Date | null {
  const reference = new Date(now.getTime() - CANARY_RUN_GRACE_MS);
  const runs = cronPatterns(timetable)
    .flatMap((pattern) =>
      new Cron(pattern, { timezone: timetable.timeZone }).previousRuns(2, reference),
    )
    .sort((a, b) => b.getTime() - a.getTime());
  return runs[1] ?? null;
}
