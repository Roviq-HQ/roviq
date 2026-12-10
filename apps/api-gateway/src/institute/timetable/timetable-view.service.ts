import { Injectable } from '@nestjs/common';
import {
  BusinessException,
  ErrorCode,
  type TimetableOverrideType,
  WEEKDAY_BY_JS_DAY,
  type Weekday,
} from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { TimetableRepository } from './repositories/timetable.repository.ts';
import type {
  TeacherNameOption,
  TimetableDayOverrideRecord,
  TimetableEntryRecord,
  TimetablePeriodRecord,
  TimetableRecord,
} from './repositories/types.ts';
import { assertTimetableCell, assertTimetableRefs } from './timetable-refs.ts';

/** A section or staff weekly grid: the period rows, the working days, and the cells. */
export interface TimetableGrid {
  timetableId: string;
  periods: TimetablePeriodRecord[];
  workingDays: Weekday[];
  entries: TimetableEntryRecord[];
  /** Display name of the teacher (staff view only; null for section view). */
  teacherName: string | null;
}

/** A single resolved cell for a specific date (master entry with overrides applied). */
export interface DayScheduleSlot {
  periodId: string;
  label: string;
  /** The period's `sequence`. */
  sequence: number;
  kind: TimetablePeriodRecord['kind'];
  startTime: string;
  endTime: string;
  splitIndex: number;
  splitLabel: string | null;
  sectionId: string;
  subjectId: string | null;
  teacherId: string | null;
  room: string | null;
  isOverride: boolean;
  overrideType: TimetableOverrideType | null;
}

/**
 * A slot of the caller's own day, with the names a teacher's screen shows. A `BREAK` slot is one of
 * the timetable's breaks: it has no section, subject or room.
 */
export interface TeachingSlot {
  periodId: string;
  periodLabel: string;
  periodNumber: number;
  /** Place among the timetable's `PERIOD` rows by sequence; null for a break or an extra. */
  teachingPeriodNumber: number | null;
  kind: TimetablePeriodRecord['kind'];
  startTime: string;
  endTime: string;
  sectionId: string | null;
  sectionLabel: string | null;
  sectionName: I18nContent | null;
  standardName: I18nContent | null;
  subjectId: string | null;
  subjectName: string | null;
  room: string | null;
  isOverride: boolean;
}

export interface DaySchedule {
  date: string;
  dayOfWeek: Weekday;
  sectionId: string;
  timetableId: string | null;
  slots: DayScheduleSlot[];
}

export interface CreateOverrideServiceInput {
  timetableId: string;
  date: string;
  sectionId: string;
  periodId: string;
  splitIndex: number;
  overrideType: TimetableOverrideType;
  subjectId?: string | null;
  teacherId?: string | null;
  room?: string | null;
  reason?: string | null;
}

/** YYYY-MM-DD → Weekday, parsed as UTC so it never shifts across timezones. */
function weekdayOf(dateIso: string): Weekday {
  const jsDay = new Date(`${dateIso}T00:00:00Z`).getUTCDay();
  const weekday = WEEKDAY_BY_JS_DAY[jsDay];
  if (!weekday)
    throw new BusinessException(ErrorCode.VALIDATION_FAILED, `Invalid date "${dateIso}"`);
  return weekday;
}

@Injectable()
export class TimetableViewService {
  constructor(
    private readonly repo: TimetableRepository,
    private readonly eventBus: EventBusService,
  ) {}

  /** Resolve the timetable to view: the explicit one, else the active one covering the section. */
  private async resolveForSection(
    sectionId: string,
    timetableId?: string,
  ): Promise<TimetableRecord | null> {
    if (timetableId) return this.repo.findTimetableById(timetableId);
    const page = await this.repo.listTimetables({
      sectionId,
      status: 'ACTIVE',
      page: 1,
      perPage: 1,
    });
    return page.docs[0] ?? null;
  }

  async sectionTimetable(sectionId: string, timetableId?: string): Promise<TimetableGrid | null> {
    const timetable = await this.resolveForSection(sectionId, timetableId);
    if (!timetable) return null;
    const [periods, entries] = await Promise.all([
      this.repo.findPeriods(timetable.id),
      this.repo.findEntriesBySection(timetable.id, sectionId),
    ]);
    return {
      timetableId: timetable.id,
      periods,
      workingDays: timetable.workingDays,
      entries,
      teacherName: null,
    };
  }

  /** Names-only staff options for timetable UIs (no Staff-directory read needed). */
  async teacherOptions(): Promise<TeacherNameOption[]> {
    return this.repo.findTeacherNameOptions();
  }

  async staffTimetable(teacherId: string, timetableId?: string): Promise<TimetableGrid | null> {
    const timetable = timetableId
      ? await this.repo.findTimetableById(timetableId)
      : ((await this.repo.listTimetables({ status: 'ACTIVE', page: 1, perPage: 1 })).docs[0] ??
        null);
    if (!timetable) return null;
    const [periods, entries] = await Promise.all([
      this.repo.findPeriods(timetable.id),
      this.repo.findEntriesByTeacher(timetable.id, teacherId),
    ]);
    // Resolved server-side so teacher-role callers (who cannot read the
    // staff directory) still get a display name for print headers.
    const labels = await this.repo.resolveLabels({
      subjectIds: [],
      sectionIds: [],
      teacherIds: [teacherId],
    });
    return {
      timetableId: timetable.id,
      periods,
      workingDays: timetable.workingDays,
      entries,
      teacherName: labels.teachers[teacherId] ?? null,
    };
  }

  async daySchedule(date: string, sectionId: string, timetableId?: string): Promise<DaySchedule> {
    const dayOfWeek = weekdayOf(date);
    await assertTimetableRefs(this.repo, { sectionIds: [sectionId] });
    const timetable = await this.resolveForSection(sectionId, timetableId);
    if (!timetable || !this.isActiveDay(timetable, date, dayOfWeek)) {
      return { date, dayOfWeek, sectionId, timetableId: timetable?.id ?? null, slots: [] };
    }

    const [periods, entries, overrides] = await Promise.all([
      this.repo.findPeriods(timetable.id),
      this.repo.findEntriesBySection(timetable.id, sectionId),
      this.repo.findOverridesByDate(timetable.id, date),
    ]);

    const dayEntries = entries.filter((e) => e.dayOfWeek === dayOfWeek);
    const sectionOverrides = overrides.filter((o) => o.sectionId === sectionId);
    const slots = this.buildSlots(sectionId, periods, dayEntries, sectionOverrides);
    return { date, dayOfWeek, sectionId, timetableId: timetable.id, slots };
  }

  /** A teacher's slots on a date: the active timetable's cells with that date's overrides applied. */
  async staffDaySchedule(date: string, teacherId: string): Promise<DayScheduleSlot[]> {
    return (await this.teacherDay(date, teacherId)).slots;
  }

  /**
   * The slots of `staffDaySchedule` with section, standard and subject names, and the timetable's
   * breaks between them. A day without a slot of the teacher has no break either.
   */
  async teachingDay(date: string, teacherId: string): Promise<TeachingSlot[]> {
    const { slots, periods } = await this.teacherDay(date, teacherId);
    if (slots.length === 0) return [];
    const names = await this.repo.findSlotNames({
      sectionIds: slots.map((slot) => slot.sectionId),
      subjectIds: slots.flatMap((slot) => (slot.subjectId ? [slot.subjectId] : [])),
    });
    const sections = new Map(names.sections.map((row) => [row.id, row]));
    const subjects = new Map(names.subjects.map((row) => [row.id, row.name]));
    const teachingNumbers = new Map(
      periods
        .filter((period) => period.kind === 'PERIOD')
        .sort((a, b) => a.sequence - b.sequence)
        .map((period, index) => [period.id, index + 1]),
    );
    const breaks: TeachingSlot[] = periods
      .filter((period) => period.kind === 'BREAK')
      .map((period) => ({
        periodId: period.id,
        periodLabel: period.label,
        periodNumber: period.sequence,
        teachingPeriodNumber: null,
        kind: period.kind,
        startTime: period.startTime,
        endTime: period.endTime,
        sectionId: null,
        sectionLabel: null,
        sectionName: null,
        standardName: null,
        subjectId: null,
        subjectName: null,
        room: null,
        isOverride: false,
      }));
    const taught = slots.map((slot): TeachingSlot => {
      const section = sections.get(slot.sectionId);
      return {
        periodId: slot.periodId,
        periodLabel: slot.label,
        periodNumber: slot.sequence,
        teachingPeriodNumber: teachingNumbers.get(slot.periodId) ?? null,
        kind: slot.kind,
        startTime: slot.startTime,
        endTime: slot.endTime,
        sectionId: slot.sectionId,
        sectionLabel: section?.displayLabel ?? null,
        sectionName: section?.name ?? null,
        standardName: section?.standardName ?? null,
        subjectId: slot.subjectId,
        subjectName: slot.subjectId ? (subjects.get(slot.subjectId) ?? null) : null,
        room: slot.room,
        isOverride: slot.isOverride,
      };
    });
    // Stable: slots of one period keep the order `teacherSlots` gave them.
    return [...taught, ...breaks].sort(
      (a, b) => a.startTime.localeCompare(b.startTime) || a.periodNumber - b.periodNumber,
    );
  }

  /** The teacher's slots on a date and the periods of the timetable they come from. */
  private async teacherDay(
    date: string,
    teacherId: string,
  ): Promise<{ slots: DayScheduleSlot[]; periods: TimetablePeriodRecord[] }> {
    const dayOfWeek = weekdayOf(date);
    const timetable =
      (await this.repo.listTimetables({ status: 'ACTIVE', page: 1, perPage: 1 })).docs[0] ?? null;
    if (!timetable || !this.isActiveDay(timetable, date, dayOfWeek)) {
      return { slots: [], periods: [] };
    }
    const [periods, entries, overrides] = await Promise.all([
      this.repo.findPeriods(timetable.id),
      this.repo.findEntriesByTimetable(timetable.id),
      this.repo.findOverridesByDate(timetable.id, date),
    ]);
    const slots = this.teacherSlots(
      teacherId,
      periods,
      entries.filter((e) => e.dayOfWeek === dayOfWeek),
      overrides,
    );
    return { slots, periods };
  }

  async createOverride(input: CreateOverrideServiceInput): Promise<TimetableDayOverrideRecord> {
    const timetable = await this.repo.findTimetableById(input.timetableId);
    if (!timetable)
      throw new BusinessException(
        ErrorCode.TIMETABLE_NOT_FOUND,
        `Timetable ${input.timetableId} not found`,
      );

    await assertTimetableCell(this.repo, input);
    await assertTimetableRefs(this.repo, {
      subjectIds: [input.subjectId],
      teacherIds: [input.teacherId],
    });

    // Snapshot the master cell so history survives later master edits.
    const dayOfWeek = weekdayOf(input.date);
    const entries = await this.repo.findEntriesBySection(input.timetableId, input.sectionId);
    const master = entries.find(
      (e) =>
        e.periodId === input.periodId &&
        e.dayOfWeek === dayOfWeek &&
        e.splitIndex === input.splitIndex,
    );

    const override = await this.repo.createOverride({
      timetableId: input.timetableId,
      date: input.date,
      sectionId: input.sectionId,
      periodId: input.periodId,
      splitIndex: input.splitIndex,
      overrideType: input.overrideType,
      subjectId: input.subjectId ?? null,
      teacherId: input.teacherId ?? null,
      room: input.room ?? null,
      originalSubjectId: master?.subjectId ?? null,
      originalTeacherId: master?.teacherId ?? null,
      reason: input.reason ?? null,
    });
    this.eventBus.emit(EVENT_PATTERNS.TIMETABLE.day_overridden, {
      overrideId: override.id,
      timetableId: input.timetableId,
      tenantId: timetable.tenantId,
      sectionId: input.sectionId,
      date: input.date,
    });
    return override;
  }

  listOverrides(timetableId: string, date: string): Promise<TimetableDayOverrideRecord[]> {
    return this.repo.findOverridesByDate(timetableId, date);
  }

  async clearOverride(id: string): Promise<boolean> {
    const override = await this.repo.findOverrideById(id);
    if (!override)
      throw new BusinessException(
        ErrorCode.TIMETABLE_OVERRIDE_NOT_FOUND,
        `Override ${id} not found`,
      );
    await this.repo.softDeleteOverride(id);
    this.eventBus.emit(EVENT_PATTERNS.TIMETABLE.override_cleared, {
      overrideId: id,
      timetableId: override.timetableId,
      tenantId: override.tenantId,
    });
    return true;
  }

  // ── helpers ───────────────────────────────────────────────────────────────

  private isActiveDay(timetable: TimetableRecord, date: string, dayOfWeek: Weekday): boolean {
    return (
      date >= timetable.effectiveFrom &&
      date <= timetable.effectiveTo &&
      timetable.workingDays.includes(dayOfWeek)
    );
  }

  /**
   * The cells a teacher takes on one day, by the rule `buildSlots` applies to a section: an
   * override replaces the master cell's teacher, subject and room, and a cancellation removes it.
   */
  private teacherSlots(
    teacherId: string,
    periods: TimetablePeriodRecord[],
    dayEntries: TimetableEntryRecord[],
    overrides: TimetableDayOverrideRecord[],
  ): DayScheduleSlot[] {
    const periodById = new Map(periods.map((p) => [p.id, p]));
    const cellKey = (cell: { sectionId: string; periodId: string; splitIndex: number }) =>
      `${cell.sectionId}|${cell.periodId}|${cell.splitIndex}`;
    const cells = new Map<
      string,
      { base?: TimetableEntryRecord; override?: TimetableDayOverrideRecord }
    >();
    for (const entry of dayEntries) cells.set(cellKey(entry), { base: entry });
    for (const override of overrides) {
      const key = cellKey(override);
      cells.set(key, { ...cells.get(key), override });
    }

    const slots: DayScheduleSlot[] = [];
    for (const { base, override } of cells.values()) {
      const cell = base ?? override;
      if (!cell) continue;
      const period = periodById.get(cell.periodId);
      // A break is never taught, as in `buildSlots`, even if a cell was left on a period made a break.
      if (!period || period.kind === 'BREAK' || override?.overrideType === 'CANCELLATION') continue;
      if ((override?.teacherId ?? base?.teacherId ?? null) !== teacherId) continue;
      slots.push({
        periodId: period.id,
        label: period.label,
        sequence: period.sequence,
        kind: period.kind,
        startTime: period.startTime,
        endTime: period.endTime,
        splitIndex: cell.splitIndex,
        splitLabel: base?.splitLabel ?? null,
        sectionId: cell.sectionId,
        subjectId: override?.subjectId ?? base?.subjectId ?? null,
        teacherId,
        room: override?.room ?? base?.room ?? null,
        isOverride: Boolean(override),
        overrideType: override?.overrideType ?? null,
      });
    }
    return slots.sort(
      (a, b) =>
        a.startTime.localeCompare(b.startTime) ||
        a.sequence - b.sequence ||
        a.sectionId.localeCompare(b.sectionId) ||
        a.splitIndex - b.splitIndex,
    );
  }

  /** Build the ordered day slots: master cells per period with overrides layered on. */
  private buildSlots(
    sectionId: string,
    periods: TimetablePeriodRecord[],
    dayEntries: TimetableEntryRecord[],
    overrides: TimetableDayOverrideRecord[],
  ): DayScheduleSlot[] {
    const slots: DayScheduleSlot[] = [];
    const sorted = [...periods].sort((a, b) => a.sequence - b.sequence);

    for (const period of sorted) {
      if (period.kind === 'BREAK') {
        slots.push({
          periodId: period.id,
          label: period.label,
          sequence: period.sequence,
          kind: 'BREAK',
          startTime: period.startTime,
          endTime: period.endTime,
          splitIndex: 0,
          splitLabel: null,
          sectionId,
          subjectId: null,
          teacherId: null,
          room: null,
          isOverride: false,
          overrideType: null,
        });
        continue;
      }

      const cells = new Map(
        dayEntries.filter((e) => e.periodId === period.id).map((e) => [e.splitIndex, e]),
      );
      const periodOverrides = new Map(
        overrides.filter((o) => o.periodId === period.id).map((o) => [o.splitIndex, o]),
      );
      const splitIndices = new Set<number>([...cells.keys(), ...periodOverrides.keys()]);

      if (splitIndices.size === 0) {
        // Vacant period — still render the row so the day grid is complete.
        slots.push({
          periodId: period.id,
          label: period.label,
          sequence: period.sequence,
          kind: period.kind,
          startTime: period.startTime,
          endTime: period.endTime,
          splitIndex: 0,
          splitLabel: null,
          sectionId,
          subjectId: null,
          teacherId: null,
          room: null,
          isOverride: false,
          overrideType: null,
        });
        continue;
      }

      for (const splitIndex of [...splitIndices].sort((a, b) => a - b)) {
        const base = cells.get(splitIndex);
        const ov = periodOverrides.get(splitIndex);
        if (ov?.overrideType === 'CANCELLATION') continue; // free period that day

        slots.push({
          periodId: period.id,
          label: period.label,
          sequence: period.sequence,
          kind: period.kind,
          startTime: period.startTime,
          endTime: period.endTime,
          splitIndex,
          splitLabel: base?.splitLabel ?? null,
          sectionId,
          subjectId: ov?.subjectId ?? base?.subjectId ?? null,
          teacherId: ov?.teacherId ?? base?.teacherId ?? null,
          room: ov?.room ?? base?.room ?? null,
          isOverride: Boolean(ov),
          overrideType: ov?.overrideType ?? null,
        });
      }
    }
    return slots;
  }
}
