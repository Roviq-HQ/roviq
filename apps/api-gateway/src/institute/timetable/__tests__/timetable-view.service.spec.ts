import type { EventBusService } from '@roviq/event-bus';
import { createMock } from '@roviq/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimetableRepository } from '../repositories/timetable.repository.ts';
import type {
  TimetableDayOverrideRecord,
  TimetableEntryRecord,
  TimetablePeriodRecord,
  TimetableRecord,
} from '../repositories/types.ts';
import { TimetableViewService } from '../timetable-view.service.ts';

const TT = '11111111-1111-1111-1111-111111111111';
const SECTION = '22222222-2222-2222-2222-222222222222';
const P1 = 'aaaaaaaa-0000-0000-0000-000000000001';
const LUNCH = 'aaaaaaaa-0000-0000-0000-000000000002';
const TEACHER = '55555555-5555-5555-5555-555555555555';
const SUB = '66666666-6666-6666-6666-666666666666';

// 2026-05-25 is a Monday.
const MONDAY = '2026-05-25';

function timetable(over: Partial<TimetableRecord> = {}): TimetableRecord {
  return {
    id: TT,
    tenantId: 'tenant',
    academicYearId: 'ay',
    name: { en: 'TT' },
    description: null,
    status: 'ACTIVE',
    effectiveFrom: '2026-04-01',
    effectiveTo: '2027-03-31',
    workingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'],
    dayStartTime: '08:00:00',
    defaultPeriodDurationMins: 45,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

const periods: TimetablePeriodRecord[] = [
  {
    id: P1,
    tenantId: 'tenant',
    timetableId: TT,
    kind: 'PERIOD',
    label: '1',
    sequence: 1,
    startTime: '08:00:00',
    endTime: '08:45:00',
    session: 'MAIN',
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: LUNCH,
    tenantId: 'tenant',
    timetableId: TT,
    kind: 'BREAK',
    label: 'Lunch',
    sequence: 2,
    startTime: '08:45:00',
    endTime: '09:15:00',
    session: 'MAIN',
    createdAt: new Date(),
    updatedAt: new Date(),
  },
];

function entry(over: Partial<TimetableEntryRecord> = {}): TimetableEntryRecord {
  return {
    id: 'e1',
    tenantId: 'tenant',
    timetableId: TT,
    periodId: P1,
    sectionId: SECTION,
    dayOfWeek: 'MONDAY',
    splitIndex: 0,
    splitLabel: null,
    subjectId: SUB,
    teacherId: TEACHER,
    room: '101',
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

function override(over: Partial<TimetableDayOverrideRecord> = {}): TimetableDayOverrideRecord {
  return {
    id: 'o1',
    tenantId: 'tenant',
    timetableId: TT,
    date: MONDAY,
    sectionId: SECTION,
    periodId: P1,
    splitIndex: 0,
    overrideType: 'SUBSTITUTION',
    subjectId: null,
    teacherId: null,
    room: null,
    originalSubjectId: null,
    originalTeacherId: null,
    reason: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

describe('TimetableViewService.daySchedule', () => {
  let repo: TimetableRepository;
  let service: TimetableViewService;

  beforeEach(() => {
    repo = createMock<TimetableRepository>({
      findTimetableById: vi.fn().mockResolvedValue(timetable()),
      listTimetables: vi
        .fn()
        .mockResolvedValue({ docs: [timetable()], total: 1, page: 1, perPage: 1, totalPages: 1 }),
      findPeriods: vi.fn().mockResolvedValue(periods),
      findEntriesBySection: vi.fn().mockResolvedValue([entry()]),
      findOverridesByDate: vi.fn().mockResolvedValue([]),
    });
    service = new TimetableViewService(repo, createMock<EventBusService>({ emit: vi.fn() }));
  });

  it('returns the master cell when there is no override', async () => {
    const schedule = await service.daySchedule(MONDAY, SECTION, TT);
    expect(schedule.dayOfWeek).toBe('MONDAY');
    const slot = schedule.slots.find((s) => s.periodId === P1);
    expect(slot).toMatchObject({ teacherId: TEACHER, subjectId: SUB, isOverride: false });
    // The break renders as a non-assignable slot.
    expect(schedule.slots.find((s) => s.periodId === LUNCH)?.kind).toBe('BREAK');
  });

  it('applies a substitution override (teacher replaced, isOverride=true)', async () => {
    const substitute = '77777777-7777-7777-7777-777777777777';
    vi.mocked(repo.findOverridesByDate).mockResolvedValue([
      override({ overrideType: 'SUBSTITUTION', teacherId: substitute }),
    ]);
    const schedule = await service.daySchedule(MONDAY, SECTION, TT);
    const slot = schedule.slots.find((s) => s.periodId === P1);
    expect(slot).toMatchObject({
      teacherId: substitute,
      subjectId: SUB, // falls back to master subject
      isOverride: true,
      overrideType: 'SUBSTITUTION',
    });
  });

  it('omits a cancelled period for that date', async () => {
    vi.mocked(repo.findOverridesByDate).mockResolvedValue([
      override({ overrideType: 'CANCELLATION' }),
    ]);
    const schedule = await service.daySchedule(MONDAY, SECTION, TT);
    expect(schedule.slots.find((s) => s.periodId === P1 && s.kind === 'PERIOD')).toBeUndefined();
  });

  it('returns no slots when the date falls outside the timetable range', async () => {
    const schedule = await service.daySchedule('2030-01-07', SECTION, TT);
    expect(schedule.slots).toEqual([]);
  });

  it('returns no slots when the weekday is not a working day', async () => {
    vi.mocked(repo.findTimetableById).mockResolvedValue(
      timetable({ workingDays: ['TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'] }),
    );
    const schedule = await service.daySchedule(MONDAY, SECTION, TT);
    expect(schedule.slots).toEqual([]);
  });

  it('renders a vacant period (no entry, no override) as an empty slot', async () => {
    vi.mocked(repo.findEntriesBySection).mockResolvedValue([]);
    const schedule = await service.daySchedule(MONDAY, SECTION, TT);
    const slot = schedule.slots.find((s) => s.periodId === P1);
    expect(slot).toMatchObject({ teacherId: null, subjectId: null, isOverride: false });
  });
});

describe('TimetableViewService.staffTimetable teacherName', () => {
  let repo: TimetableRepository;
  let service: TimetableViewService;

  beforeEach(() => {
    repo = createMock<TimetableRepository>({
      listTimetables: vi
        .fn()
        .mockResolvedValue({ docs: [timetable()], total: 1, page: 1, perPage: 1, totalPages: 1 }),
      findPeriods: vi.fn().mockResolvedValue(periods),
      findEntriesByTeacher: vi.fn().mockResolvedValue([entry()]),
      findEntriesBySection: vi.fn().mockResolvedValue([entry()]),
      resolveLabels: vi.fn().mockResolvedValue({
        subjects: {},
        sections: {},
        teachers: { [TEACHER]: 'Rajesh Sharma' },
      }),
    });
    service = new TimetableViewService(repo, createMock<EventBusService>({ emit: vi.fn() }));
  });

  it('resolves the teacher display name for the staff view', async () => {
    const grid = await service.staffTimetable(TEACHER);
    expect(grid?.teacherName).toBe('Rajesh Sharma');
    expect(repo.resolveLabels).toHaveBeenCalledWith({
      subjectIds: [],
      sectionIds: [],
      teacherIds: [TEACHER],
    });
  });

  it('returns null teacherName when the teacher has no staff profile', async () => {
    vi.mocked(repo.resolveLabels).mockResolvedValue({ subjects: {}, sections: {}, teachers: {} });
    const grid = await service.staffTimetable(TEACHER);
    expect(grid?.teacherName).toBeNull();
  });

  it('leaves teacherName null for the section view', async () => {
    const grid = await service.sectionTimetable(SECTION);
    expect(grid?.teacherName).toBeNull();
  });
});

describe('TimetableViewService.teacherOptions', () => {
  let repo: TimetableRepository;
  let service: TimetableViewService;

  beforeEach(() => {
    repo = createMock<TimetableRepository>();
    service = new TimetableViewService(repo, createMock<EventBusService>({ emit: vi.fn() }));
  });

  it('should return names-only staff options from the repository', async () => {
    const rows = [
      { membershipId: TEACHER, firstName: { en: 'Rajesh' }, lastName: { en: 'Sharma' } },
      { membershipId: 'mem-2', firstName: { en: 'Aarav' }, lastName: null },
    ];
    vi.mocked(repo.findTeacherNameOptions).mockResolvedValue(rows);

    await expect(service.teacherOptions()).resolves.toBe(rows);
    expect(repo.findTeacherNameOptions).toHaveBeenCalledTimes(1);
  });
});

describe('TimetableViewService.staffDaySchedule and teachingDay', () => {
  const OTHER_TEACHER = '77777777-7777-7777-7777-777777777777';
  const OTHER_SECTION = '88888888-8888-8888-8888-888888888888';
  let repo: TimetableRepository;
  let service: TimetableViewService;

  beforeEach(() => {
    repo = createMock<TimetableRepository>({
      listTimetables: vi
        .fn()
        .mockResolvedValue({ docs: [timetable()], total: 1, page: 1, perPage: 1, totalPages: 1 }),
      findPeriods: vi.fn().mockResolvedValue(periods),
      findEntriesByTimetable: vi
        .fn()
        .mockResolvedValue([
          entry(),
          entry({ id: 'e2', sectionId: OTHER_SECTION, teacherId: OTHER_TEACHER, room: '202' }),
          entry({ id: 'e3', dayOfWeek: 'TUESDAY' }),
        ]),
      findOverridesByDate: vi.fn().mockResolvedValue([]),
      findSlotNames: vi.fn().mockResolvedValue({
        sections: [
          { id: SECTION, name: { en: 'A' }, displayLabel: '5-A', standardName: { en: 'Class 5' } },
        ],
        subjects: [{ id: SUB, name: 'Mathematics' }],
      }),
    });
    service = new TimetableViewService(repo, createMock<EventBusService>({ emit: vi.fn() }));
  });

  it("should return the teacher's own cells of that weekday", async () => {
    const slots = await service.staffDaySchedule(MONDAY, TEACHER);

    expect(slots.map((slot) => [slot.sectionId, slot.room, slot.isOverride])).toEqual([
      [SECTION, '101', false],
    ]);
  });

  it('should drop a cell another teacher substitutes', async () => {
    vi.mocked(repo.findOverridesByDate).mockResolvedValue([override({ teacherId: OTHER_TEACHER })]);

    await expect(service.staffDaySchedule(MONDAY, TEACHER)).resolves.toEqual([]);
  });

  it("should add another teacher's cell the teacher substitutes", async () => {
    vi.mocked(repo.findOverridesByDate).mockResolvedValue([
      override({ sectionId: OTHER_SECTION, teacherId: TEACHER }),
    ]);

    const slots = await service.staffDaySchedule(MONDAY, TEACHER);

    expect(slots.map((slot) => [slot.sectionId, slot.room, slot.isOverride])).toEqual([
      [SECTION, '101', false],
      [OTHER_SECTION, '202', true],
    ]);
  });

  it('should drop a cancelled cell', async () => {
    vi.mocked(repo.findOverridesByDate).mockResolvedValue([
      override({ overrideType: 'CANCELLATION' }),
    ]);

    await expect(service.staffDaySchedule(MONDAY, TEACHER)).resolves.toEqual([]);
  });

  it('should return no slot outside the timetable range', async () => {
    await expect(service.staffDaySchedule('2027-05-24', TEACHER)).resolves.toEqual([]);
  });

  it('should name the section, standard, subject and period number of each slot, then the break', async () => {
    await expect(service.teachingDay(MONDAY, TEACHER)).resolves.toEqual([
      {
        periodId: P1,
        periodLabel: '1',
        periodNumber: 1,
        teachingPeriodNumber: 1,
        kind: 'PERIOD',
        startTime: '08:00:00',
        endTime: '08:45:00',
        sectionId: SECTION,
        sectionLabel: '5-A',
        sectionName: { en: 'A' },
        standardName: { en: 'Class 5' },
        subjectId: SUB,
        subjectName: 'Mathematics',
        room: '101',
        isOverride: false,
      },
      {
        periodId: LUNCH,
        periodLabel: 'Lunch',
        periodNumber: 2,
        teachingPeriodNumber: null,
        kind: 'BREAK',
        startTime: '08:45:00',
        endTime: '09:15:00',
        sectionId: null,
        sectionLabel: null,
        sectionName: null,
        standardName: null,
        subjectId: null,
        subjectName: null,
        room: null,
        isOverride: false,
      },
    ]);
    expect(repo.findSlotNames).toHaveBeenCalledWith({ sectionIds: [SECTION], subjectIds: [SUB] });
  });

  it('should return no break on a day the teacher has no slot', async () => {
    await expect(
      service.teachingDay(MONDAY, '99999999-9999-9999-9999-999999999999'),
    ).resolves.toEqual([]);
    expect(repo.findSlotNames).not.toHaveBeenCalled();
  });

  it('should never give the teacher a cell left on a period that became a break', async () => {
    vi.mocked(repo.findEntriesByTimetable).mockResolvedValue([
      entry(),
      entry({ id: 'e4', periodId: LUNCH }),
    ]);

    const day = await service.teachingDay(MONDAY, TEACHER);

    expect(day.map((slot) => [slot.periodId, slot.kind, slot.sectionId])).toEqual([
      [P1, 'PERIOD', SECTION],
      [LUNCH, 'BREAK', null],
    ]);
    expect((await service.staffDaySchedule(MONDAY, TEACHER)).map((slot) => slot.periodId)).toEqual([
      P1,
    ]);
  });
});
