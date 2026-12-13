import { describe, expect, it } from 'vitest';
import {
  type CanaryTimetable,
  canaryExpectedSince,
  parseCanaryDays,
  parseCanaryTimeZone,
  parseCanaryWindows,
} from '../canary-timetable.ts';

const MON_TO_SAT = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'] as const;

function timetableOf(windows?: string, days?: string, timeZone?: string): CanaryTimetable {
  const parsedWindows = parseCanaryWindows(windows);
  const parsedDays = parseCanaryDays(days);
  const parsedZone = parseCanaryTimeZone(timeZone);
  if (parsedWindows === null || parsedDays === null || parsedZone === null) {
    throw new Error('invalid timetable in the test');
  }
  return { windows: parsedWindows, days: parsedDays, timeZone: parsedZone };
}

/** An instant given as India time (UTC+05:30). */
const ist = (local: string) => new Date(`${local}+05:30`);

describe('canary timetable settings', () => {
  it('should default to every 15 minutes from 06:30 to 09:45, then hourly to 15:00', () => {
    expect(parseCanaryWindows(undefined)).toEqual([
      { start: 390, end: 585, everyMinutes: 15 },
      { start: 600, end: 900, everyMinutes: 60 },
    ]);
  });

  it('should default to Monday to Saturday in India time', () => {
    expect(parseCanaryDays(undefined)).toEqual([...MON_TO_SAT]);
    expect(parseCanaryTimeZone(undefined)).toBe('Asia/Kolkata');
  });

  it.each([
    ['a missing interval', '06:30-09:45'],
    ['an hour past 23', '06:30-24:00/15'],
    ['an end before the start', '09:45-06:30/15'],
    ['an interval under 5 minutes', '06:30-09:45/2'],
    ['overlapping windows', '06:30-10:00/15,10:00-15:00/60'],
    ['windows out of order', '10:00-15:00/60,06:30-09:45/15'],
    ['an empty window', '06:30-09:45/15,'],
  ])('should refuse %s', (_case, value) => {
    expect(parseCanaryWindows(value)).toBeNull();
  });

  it.each([
    ['an unknown day', 'MON,FUNDAY'],
    ['a repeated day', 'MON,MON'],
  ])('should refuse %s', (_case, value) => {
    expect(parseCanaryDays(value)).toBeNull();
  });

  it('should refuse a time zone the runtime does not know', () => {
    expect(parseCanaryTimeZone('Asia/Nowhere')).toBeNull();
  });
});

describe('canaryExpectedSince', () => {
  const timetable = timetableOf();
  const expected = (local: string) => canaryExpectedSince(timetable, ist(local));

  it('should expect the run before the latest one during the 15-minute window', () => {
    expect(expected('2026-12-14T08:10:00')).toEqual(ist('2026-12-14T07:45:00'));
  });

  it('should wait 5 minutes after a run starts before counting it', () => {
    expect(expected('2026-12-14T11:04:00')).toEqual(ist('2026-12-14T09:45:00'));
    expect(expected('2026-12-14T11:06:00')).toEqual(ist('2026-12-14T10:00:00'));
  });

  it("should stay at the day's second-last run overnight", () => {
    expect(expected('2026-12-14T23:30:00')).toEqual(ist('2026-12-14T14:00:00'));
    expect(expected('2026-12-15T06:00:00')).toEqual(ist('2026-12-14T14:00:00'));
  });

  it("should stay at Saturday's runs through Sunday", () => {
    expect(expected('2026-12-13T12:00:00')).toEqual(ist('2026-12-12T14:00:00'));
    expect(expected('2026-12-14T06:40:00')).toEqual(ist('2026-12-12T15:00:00'));
  });
});

/**
 * The rule in docker/openobserve/alerts/notification_canary_missing.json:
 * last_success - expected_since < 0.
 */
const fires = (lastSuccess: Date, now: Date) => {
  const since = canaryExpectedSince(timetableOf(), now);
  return since !== null && lastSuccess.getTime() < since.getTime();
};

describe('notification_canary_missing against the timetable', () => {
  it("should not fire overnight after the day's last run succeeded", () => {
    expect(fires(ist('2026-12-14T15:00:05'), ist('2026-12-15T03:00:00'))).toBe(false);
  });

  it("should not fire on Sunday after Saturday's last run succeeded", () => {
    expect(fires(ist('2026-12-12T15:00:05'), ist('2026-12-13T18:00:00'))).toBe(false);
  });

  it("should not fire on Sunday when only Saturday's last run was missed", () => {
    expect(fires(ist('2026-12-12T14:00:05'), ist('2026-12-13T18:00:00'))).toBe(false);
  });

  it('should not fire in the hourly window when one run was missed', () => {
    expect(fires(ist('2026-12-14T11:00:05'), ist('2026-12-14T12:30:00'))).toBe(false);
  });

  it('should fire in the hourly window when two runs in a row were missed', () => {
    expect(fires(ist('2026-12-14T11:00:05'), ist('2026-12-14T13:06:00'))).toBe(true);
  });

  it('should fire on Monday morning when the first two runs were missed', () => {
    expect(fires(ist('2026-12-12T15:00:05'), ist('2026-12-14T06:51:00'))).toBe(true);
  });
});
