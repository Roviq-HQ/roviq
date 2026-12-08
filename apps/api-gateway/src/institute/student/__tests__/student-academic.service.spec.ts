/**
 * ROV-167 — Unit tests for StudentAcademicService with its repository mocked (no DB).
 *
 * Focuses on the capacity-check branch of `enroll` / `changeSection`.
 */

import { createMongoAbility, type RawRuleOf } from '@casl/ability';
import {
  type AcademicYearStatus,
  type AppAbility,
  ErrorCode,
  type InstituteContext,
} from '@roviq/common-types';
import type { EventBusService } from '@roviq/event-bus';
import { createMock } from '@roviq/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudentAcademicRepository } from '../repositories/student-academic.repository.ts';
import type {
  ChangeSectionResult,
  RollNumberPlace,
  SectionCapacityRecord,
  SectionStrengthChange,
} from '../repositories/types.ts';
import { StudentAcademicService } from '../student-academic.service.ts';

vi.mock('@roviq/request-context', () => ({
  getRequestContext: vi.fn(() => ({
    tenantId: 'tenant-1',
    userId: 'user-1',
    correlationId: 'test',
  })),
}));

const NORMS = { optimal: 40, hardMax: 45, exemptionAllowed: true };

function capacity(currentStrength: number, cap: number): SectionCapacityRecord {
  return { section: { currentStrength, capacity: cap }, norms: NORMS };
}

/** What the repository read under the section lock around its own write. */
function change(before: number, after: number): SectionStrengthChange {
  return { sectionId: 'sec-1', before, after, norms: NORMS };
}

function sectionChanged(from: string, strength: SectionStrengthChange): ChangeSectionResult {
  return {
    kind: 'ok',
    row: {
      id: 'sa-1',
      studentProfileId: 'student-1',
      academicYearId: 'ay-1',
      standardId: 'std-1',
      sectionId: from,
    },
    strength,
  };
}

const ENROL_INPUT = {
  studentProfileId: 'student-1',
  academicYearId: 'ay-1',
  standardId: 'std-1',
  sectionId: 'sec-1',
};

describe('StudentAcademicService (unit)', () => {
  let service: StudentAcademicService;
  let repository: ReturnType<typeof createMock<StudentAcademicRepository>>;
  let eventBus: ReturnType<typeof createMock<EventBusService>>;

  beforeEach(() => {
    eventBus = createMock<EventBusService>({ emit: vi.fn() });
    repository = createMock<StudentAcademicRepository>();
    service = new StudentAcademicService(repository, eventBus);
  });

  /** The repository applies the capacity rule to the section it locked, then inserts. */
  function enrolInto(section: SectionCapacityRecord, strength = change(39, 40)) {
    repository.createPlacement.mockImplementation(async (_tenantId, _data, rules) => {
      rules.capacityOverride(section);
      return { kind: 'ok', id: 'sa-1', strength };
    });
  }

  describe('enroll', () => {
    beforeEach(() => {
      repository.checkEnrolTarget.mockResolvedValue({ kind: 'ok' });
    });

    it.each([
      ['section_not_found', ErrorCode.SECTION_NOT_FOUND],
      ['already_enrolled', ErrorCode.STUDENT_ALREADY_ENROLLED],
    ] as const)('answers %s with %s and emits nothing', async (kind, code) => {
      repository.createPlacement.mockResolvedValue({ kind });

      await expect(service.enroll(ENROL_INPUT)).rejects.toMatchObject({ code });
      expect(eventBus.emit).not.toHaveBeenCalled();
    });

    it('throws SECTION_CAPACITY_EXCEEDED when section is at hardMax and no overrideReason', async () => {
      enrolInto(capacity(45, 45));

      await expect(service.enroll(ENROL_INPUT)).rejects.toMatchObject({
        code: ErrorCode.SECTION_CAPACITY_EXCEEDED,
      });
      expect(eventBus.emit).not.toHaveBeenCalled();
    });

    it('rejects for capacity overflow', async () => {
      enrolInto(capacity(50, 45));

      await expect(service.enroll(ENROL_INPUT)).rejects.toMatchObject({
        code: ErrorCode.SECTION_CAPACITY_EXCEEDED,
      });
    });

    it('succeeds past capacity when overrideReason is provided', async () => {
      enrolInto(capacity(45, 45), change(45, 46));

      const result = await service.enroll({
        ...ENROL_INPUT,
        overrideReason: 'RTE admission requires seat',
      });

      expect(result).toEqual({ id: 'sa-1' });
      expect(repository.checkEnrolTarget).toHaveBeenCalledWith('tenant-1', {
        ...ENROL_INPUT,
        overrideReason: 'RTE admission requires seat',
      });
      expect(repository.createPlacement).toHaveBeenCalledWith(
        'tenant-1',
        { ...ENROL_INPUT, actorId: 'user-1' },
        expect.anything(),
      );
      // Already past optimal (45 ≥ 40) before this placement: the warning went out on the crossing.
      expect(eventBus.emit).not.toHaveBeenCalledWith('SECTION.capacity_warning', expect.anything());
      expect(eventBus.emit).toHaveBeenCalledWith('STUDENT.enrolled', {
        studentProfileId: 'student-1',
        academicYearId: 'ay-1',
        sectionId: 'sec-1',
        tenantId: 'tenant-1',
      });
    });
  });

  describe('capacity warning, once per crossing (ROV-351)', () => {
    const WARNING = { sectionId: 'sec-1', currentStrength: 40, optimal: 40, tenantId: 'tenant-1' };

    beforeEach(() => {
      repository.checkEnrolTarget.mockResolvedValue({ kind: 'ok' });
    });

    it('warns when a placement takes the section to its optimal strength', async () => {
      enrolInto(capacity(39, 45), change(39, 40));
      await service.enroll(ENROL_INPUT);
      expect(eventBus.emit).toHaveBeenCalledWith('SECTION.capacity_warning', WARNING);
      expect(eventBus.emit).toHaveBeenCalledWith('NOTIFICATION.section.capacity_warning', WARNING);
    });

    it('does not warn below the optimal strength or after it was already reached', async () => {
      for (const before of [10, 38, 40, 41]) {
        enrolInto(capacity(before, 45), change(before, before + 1));
        await service.enroll(ENROL_INPUT);
      }
      // A student who is not ENROLLED leaves the count where it was.
      enrolInto(capacity(39, 45), change(39, 39));
      await service.enroll(ENROL_INPUT);
      expect(eventBus.emit).not.toHaveBeenCalledWith('SECTION.capacity_warning', expect.anything());
      expect(eventBus.emit).not.toHaveBeenCalledWith(
        'NOTIFICATION.section.capacity_warning',
        expect.anything(),
      );
    });

    it('warns when a section change takes the new section to its optimal strength', async () => {
      repository.changeSection.mockResolvedValue(sectionChanged('sec-old', change(39, 40)));
      await service.changeSection({ studentAcademicId: 'sa-1', newSectionId: 'sec-1' });
      expect(eventBus.emit).toHaveBeenCalledWith('NOTIFICATION.section.capacity_warning', WARNING);
    });

    it('warns when a class change takes the new section to its optimal strength', async () => {
      repository.changeClass.mockImplementation(async (_tenantId, _data, rules) => {
        rules.capacityOverride(capacity(39, 45));
        return {
          kind: 'ok',
          row: {
            id: 'sa-1',
            studentProfileId: 'student-1',
            academicYearId: 'ay-1',
            standardId: 'std-old',
            sectionId: 'sec-old',
          },
          strength: change(39, 40),
        };
      });
      await service.changeClass({
        studentAcademicId: 'sa-1',
        standardId: 'std-1',
        sectionId: 'sec-1',
      });
      expect(eventBus.emit).toHaveBeenCalledWith('NOTIFICATION.section.capacity_warning', WARNING);
    });

    it('does not warn when a class change is refused for capacity', async () => {
      repository.changeClass.mockImplementation(async (_tenantId, _data, rules) => {
        rules.capacityOverride(capacity(45, 45));
        return { kind: 'academic_not_found' };
      });
      await expect(
        service.changeClass({ studentAcademicId: 'sa-1', standardId: 'std-1', sectionId: 'sec-1' }),
      ).rejects.toMatchObject({ code: ErrorCode.SECTION_CAPACITY_EXCEEDED });
      expect(eventBus.emit).not.toHaveBeenCalled();
    });

    it('does not warn when the student stays in the same section', async () => {
      repository.changeSection.mockResolvedValue(sectionChanged('sec-1', change(39, 39)));
      await service.changeSection({ studentAcademicId: 'sa-1', newSectionId: 'sec-1' });
      expect(eventBus.emit).not.toHaveBeenCalledWith(
        'NOTIFICATION.section.capacity_warning',
        expect.anything(),
      );
    });
  });

  describe('changeSection', () => {
    it('throws SECTION_CAPACITY_EXCEEDED when the target section is full', async () => {
      repository.changeSection.mockImplementation(async (_tenantId, _data, rules) => {
        rules.capacityOverride(capacity(45, 45));
        return sectionChanged('sec-old', change(45, 46));
      });

      await expect(
        service.changeSection({ studentAcademicId: 'sa-1', newSectionId: 'sec-new' }),
      ).rejects.toMatchObject({ code: ErrorCode.SECTION_CAPACITY_EXCEEDED });
      expect(repository.changeSection).toHaveBeenCalledWith(
        'tenant-1',
        { studentAcademicId: 'sa-1', sectionId: 'sec-new', actorId: 'user-1' },
        expect.anything(),
      );
      expect(eventBus.emit).not.toHaveBeenCalled();
    });

    it.each([
      ['academic_not_found', ErrorCode.STUDENT_ACADEMIC_NOT_FOUND],
      ['standard_not_found', ErrorCode.STANDARD_NOT_FOUND],
      ['section_not_found', ErrorCode.SECTION_NOT_FOUND],
    ] as const)('answers %s with %s and emits nothing', async (kind, code) => {
      repository.changeSection.mockResolvedValue({ kind });

      await expect(
        service.changeSection({ studentAcademicId: 'sa-1', newSectionId: 'sec-new' }),
      ).rejects.toMatchObject({ code });
      expect(eventBus.emit).not.toHaveBeenCalled();
    });
  });

  describe('roll numbers (ROV-406)', () => {
    const PLACE: RollNumberPlace = {
      sectionId: 'sec-1',
      standardId: 'std-1',
      academicYearId: 'ay-1',
      academicYearStatus: 'ACTIVE',
      student: null,
    };
    const updateAll = { action: 'update', subject: 'Student' } as const;
    const access = (rules: RawRuleOf<AppAbility>[]) => ({
      user: createMock<InstituteContext>({ tenantId: 'tenant-1', userId: 'user-1' }),
      ability: createMongoAbility<AppAbility>(rules),
    });
    const RENUMBER = { sectionId: 'sec-1', academicYearId: 'ay-1', order: 'NAME' } as const;

    /** The repository applies the rules to the place it read, then numbers the section. */
    function renumberAt(place: RollNumberPlace) {
      repository.renumberSection.mockImplementation(async (_tenantId, _data, rules) => {
        rules.assertMayChange(place);
        return { kind: 'ok', numbered: 3 };
      });
    }

    it.each(['ACTIVE', 'PLANNING'] as const)(
      'should renumber a section of a %s year',
      async (status) => {
        renumberAt({ ...PLACE, academicYearStatus: status });

        await expect(service.renumberSection(RENUMBER, access([updateAll]))).resolves.toBe(3);
      },
    );

    it.each(['COMPLETING', 'ARCHIVED'] as const satisfies readonly AcademicYearStatus[])(
      'should refuse a section of a %s year',
      async (status) => {
        renumberAt({ ...PLACE, academicYearStatus: status });

        await expect(service.renumberSection(RENUMBER, access([updateAll]))).rejects.toMatchObject({
          code: ErrorCode.ACADEMIC_YEAR_CLOSED,
        });
      },
    );

    it('should refuse a section outside the role condition before looking at the year', async () => {
      renumberAt({ ...PLACE, academicYearStatus: 'ARCHIVED' });
      const limited = access([
        { action: 'update', subject: 'Student', conditions: { sectionId: 'sec-2' } },
      ]);

      await expect(service.renumberSection(RENUMBER, limited)).rejects.toMatchObject({
        code: ErrorCode.FORBIDDEN,
      });
    });

    it('should save a typed number trimmed', async () => {
      repository.updateRollNumber.mockResolvedValue({ kind: 'not_found' });

      await expect(
        service.updateRollNumber(
          { studentAcademicId: 'sa-1', rollNumber: ' 12A ', version: 2 },
          access([updateAll]),
        ),
      ).rejects.toMatchObject({ code: ErrorCode.STUDENT_ACADEMIC_NOT_FOUND });

      expect(repository.updateRollNumber.mock.calls[0]?.[1]).toEqual({
        studentAcademicId: 'sa-1',
        rollNumber: '12A',
        version: 2,
        actorId: 'user-1',
      });
    });

    it.each(['', '   '])('should remove the number when %j is typed', async (typed) => {
      repository.updateRollNumber.mockResolvedValue({ kind: 'not_found' });

      await expect(
        service.updateRollNumber(
          { studentAcademicId: 'sa-1', rollNumber: typed, version: 2 },
          access([updateAll]),
        ),
      ).rejects.toMatchObject({ code: ErrorCode.STUDENT_ACADEMIC_NOT_FOUND });

      expect(repository.updateRollNumber.mock.calls[0]?.[1].rollNumber).toBeNull();
    });

    it.each(['A-1', '12 3', '12345678901', 'रोल'])(
      'should refuse %j before reaching the repository',
      async (typed) => {
        await expect(
          service.updateRollNumber(
            { studentAcademicId: 'sa-1', rollNumber: typed, version: 2 },
            access([updateAll]),
          ),
        ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
        expect(repository.updateRollNumber).not.toHaveBeenCalled();
      },
    );

    it('should name the holder of a taken number in the error details', async () => {
      repository.updateRollNumber.mockResolvedValue({
        kind: 'taken',
        holderStudentProfileId: 'student-9',
      });

      await expect(
        service.updateRollNumber(
          { studentAcademicId: 'sa-1', rollNumber: '3', version: 2 },
          access([updateAll]),
        ),
      ).rejects.toMatchObject({
        code: ErrorCode.ROLL_NUMBER_TAKEN,
        details: { holderStudentProfileId: 'student-9' },
      });
    });
  });
});
