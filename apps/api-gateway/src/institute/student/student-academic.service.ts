import { subject } from '@casl/ability';
import type { InstituteReadAccess } from '@roviq/casl';
import {
  AcademicYearStatus,
  BusinessException,
  ErrorCode,
  PromotionStatus,
  ROLL_NUMBER_PATTERN,
} from '@roviq/common-types';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
/**
 * Student enrollment + section change service (ROV-154).
 *
 * Handles capacity checks (warn at optimal, hard-block at hard_max),
 * section strength updates, and NATS event emission.
 */

import { Injectable, Logger } from '@nestjs/common';
import { EventBusService } from '@roviq/event-bus';
import { getRequestContext } from '@roviq/request-context';
import type { ChangeStudentClassInput } from './dto/change-student-class.input.ts';
import type { EnrollStudentInput, UpdateStudentSectionInput } from './dto/enroll-student.input.ts';
import type {
  RenumberSectionRollNumbersInput,
  UpdateStudentRollNumberInput,
} from './dto/roll-number.input.ts';
import type { SetPromotionDecisionsInput } from './dto/set-promotion-decisions.input.ts';
import { StudentAcademicRepository } from './repositories/student-academic.repository.ts';
import type {
  ClassLookupFailure,
  PreviousYearResultRecord,
  PreviousYearResultUpdate,
  RollNumberRules,
  SectionStrengthChange,
  StudentAcademicHistoryRecord,
} from './repositories/types.ts';
import { capacityOverrideReason, emitSectionCapacityWarning } from './section-norms.ts';

/** Roll numbers change only in the year being run or prepared; a closing year's are fixed. */
const ROLL_NUMBER_YEAR_STATUSES: ReadonlySet<AcademicYearStatus> = new Set([
  AcademicYearStatus.PLANNING,
  AcademicYearStatus.ACTIVE,
]);

@Injectable()
export class StudentAcademicService {
  private readonly logger = new Logger(StudentAcademicService.name);

  constructor(
    private readonly repository: StudentAcademicRepository,
    private readonly eventBus: EventBusService,
  ) {}

  private getTenantId(): string {
    const { tenantId } = getRequestContext();
    if (!tenantId) throw new Error('Tenant context is required');
    return tenantId;
  }

  private getUserId(): string {
    const { userId } = getRequestContext();
    if (!userId) throw new Error('User context is required');
    return userId;
  }

  // ── LIST HISTORY (ROV-167 detail page) ───────────────────────

  /**
   * Returns the year-by-year academic history for a single student, joined
   * to academic year + standard + section labels. Used by the Academics tab
   * on the student detail page. Sorted newest year first.
   *
   * `isCurrentYear` is computed against the institute's currently-active
   * academic year (academic_years.is_active = true) so the frontend can
   * highlight the current row.
   */
  async listForStudent(studentProfileId: string) {
    return this.repository.listHistory(this.getTenantId(), studentProfileId);
  }

  // ── ENROLL ────────────────────────────────────────────────

  async enroll(input: EnrollStudentInput): Promise<{ id: string }> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();

    const target = await this.repository.checkEnrolTarget(tenantId, input);
    if (target.kind === 'student_not_found') {
      throw new BusinessException(ErrorCode.STUDENT_NOT_FOUND, 'Student not found');
    }
    if (target.kind === 'year_not_found') {
      throw new BusinessException(ErrorCode.ACADEMIC_YEAR_NOT_FOUND, 'Academic year not found');
    }
    if (target.kind !== 'ok') this.throwClassLookupFailure(target);

    const result = await this.repository.createPlacement(
      tenantId,
      {
        studentProfileId: input.studentProfileId,
        academicYearId: input.academicYearId,
        standardId: input.standardId,
        sectionId: input.sectionId,
        actorId,
      },
      { capacityOverride: (capacity) => capacityOverrideReason(capacity, input.overrideReason) },
    );
    if (result.kind === 'section_not_found') {
      throw new BusinessException(ErrorCode.SECTION_NOT_FOUND, 'Section not found');
    }
    if (result.kind === 'already_enrolled') {
      throw new BusinessException(
        ErrorCode.STUDENT_ALREADY_ENROLLED,
        'Student is already enrolled in this academic year',
      );
    }

    this.warnIfOptimalReached(tenantId, result.strength);

    this.eventBus.emit(EVENT_PATTERNS.STUDENT.enrolled, {
      studentProfileId: input.studentProfileId,
      academicYearId: input.academicYearId,
      sectionId: input.sectionId,
      tenantId,
    });

    this.logger.log(`Student ${input.studentProfileId} enrolled in section ${input.sectionId}`);
    return { id: result.id };
  }

  // ── SECTION CHANGE ────────────────────────────────────────

  async changeSection(input: UpdateStudentSectionInput): Promise<{ id: string }> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();

    const result = await this.repository.changeSection(
      tenantId,
      { studentAcademicId: input.studentAcademicId, sectionId: input.newSectionId, actorId },
      {
        capacityOverride: (capacity) => capacityOverrideReason(capacity, input.overrideReason),
      },
    );
    if (result.kind === 'academic_not_found') this.throwAcademicNotFound();
    if (result.kind !== 'ok') this.throwClassLookupFailure(result);
    const moved = result.row;

    this.warnIfOptimalReached(tenantId, result.strength);
    this.eventBus.emit(EVENT_PATTERNS.STUDENT.section_changed, {
      studentProfileId: moved.studentProfileId,
      oldSectionId: moved.sectionId,
      newSectionId: input.newSectionId,
      tenantId,
    });

    this.logger.log(
      `Student section changed: ${moved.studentProfileId} from ${moved.sectionId} to ${input.newSectionId}`,
    );

    return { id: moved.id };
  }

  // ── CLASS CHANGE (ROV-322) ────────────────────────────────

  /**
   * Moves a student to another class of the same year and rewrites last year's result to match,
   * all in one transaction.
   */
  async changeClass(input: ChangeStudentClassInput): Promise<{ id: string }> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();

    const result = await this.repository.changeClass(
      tenantId,
      {
        studentAcademicId: input.studentAcademicId,
        standardId: input.standardId,
        sectionId: input.sectionId,
        actorId,
      },
      {
        assertPlacementChanges: (row) => {
          if (row.standardId === input.standardId && row.sectionId === input.sectionId) {
            throw new BusinessException(
              ErrorCode.VALIDATION_FAILED,
              'The student is already in this class and section',
            );
          }
        },
        capacityOverride: (capacity) => capacityOverrideReason(capacity, input.overrideReason),
        previousYearResult: (previous, newStandard) =>
          this.alignedPreviousYearResult(previous, newStandard),
      },
    );
    if (result.kind === 'academic_not_found') this.throwAcademicNotFound();
    if (result.kind !== 'ok') this.throwClassLookupFailure(result);
    const moved = result.row;

    this.eventBus.emit(EVENT_PATTERNS.STUDENT.section_changed, {
      studentProfileId: moved.studentProfileId,
      oldSectionId: moved.sectionId,
      newSectionId: input.sectionId,
      tenantId,
    });
    this.eventBus.emit(EVENT_PATTERNS.STUDENT.promoted, {
      studentProfileId: moved.studentProfileId,
      tenantId,
    });
    this.warnIfOptimalReached(tenantId, result.strength);

    this.logger.log(
      `Student class changed: ${moved.studentProfileId} to standard ${input.standardId}, section ${input.sectionId}`,
    );
    return { id: moved.id };
  }

  /** Last year's result must agree with where the student now sits; TRANSFERRED is the TC flow's. */
  private alignedPreviousYearResult(
    previous: PreviousYearResultRecord,
    newStandard: { id: string; numericOrder: number },
  ): PreviousYearResultUpdate | null {
    if (previous.promotionStatus === PromotionStatus.TRANSFERRED) return null;
    if (newStandard.numericOrder < previous.numericOrder) return null;

    const promoted = newStandard.numericOrder > previous.numericOrder;
    return {
      promotionStatus: promoted ? PromotionStatus.PROMOTED : PromotionStatus.DETAINED,
      promotedToStandardId: promoted ? newStandard.id : null,
    };
  }

  // ── REMOVE FROM YEAR (ROV-322) ────────────────────────────

  /** Soft-deletes the year record; refused once the year holds any of the student's records. */
  async removeFromYear(studentAcademicId: string, rawReason: string): Promise<void> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();
    const reason = rawReason.trim();
    if (reason.length < 3 || reason.length > 500) {
      throw new BusinessException(
        ErrorCode.VALIDATION_FAILED,
        'Reason must be 3 to 500 characters',
      );
    }

    const result = await this.repository.removeFromYear(tenantId, studentAcademicId, actorId);
    if (result.kind === 'not_found') {
      throw new BusinessException(
        ErrorCode.STUDENT_ACADEMIC_NOT_FOUND,
        'Student academic record not found',
      );
    }
    if (result.kind === 'has_records') {
      throw new BusinessException(
        ErrorCode.STUDENT_YEAR_HAS_RECORDS,
        'The student has attendance, marks, assessments or report cards in this year',
      );
    }
    const removed = result.row;

    this.eventBus.emit(EVENT_PATTERNS.STUDENT.removed_from_year, {
      studentProfileId: removed.studentProfileId,
      academicYearId: removed.academicYearId,
      sectionId: removed.sectionId,
      reason,
      tenantId,
    });
    this.logger.log(
      `Student ${removed.studentProfileId} removed from year ${removed.academicYearId}`,
    );
  }

  // ── YEAR-END RESULT ───────────────────────────────────────

  /** All-or-nothing: one unknown id or TRANSFERRED record writes nothing. Read by the rollover. */
  async setPromotionDecisions(input: SetPromotionDecisionsInput): Promise<number> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();
    const ids = [...new Set(input.studentAcademicIds)];

    const result = await this.repository.setPromotionDecisions(tenantId, {
      ids,
      status: input.status,
      clearPromotedTo: input.status !== PromotionStatus.PROMOTED,
      actorId,
    });
    switch (result.kind) {
      case 'not_found':
        return this.throwAcademicNotFound();
      case 'locked':
        throw new BusinessException(
          ErrorCode.PROMOTION_DECISION_LOCKED,
          'A selected student has a transfer certificate: that result cannot be changed',
        );
      case 'ok':
        return result.updated;
    }
  }

  // ── ROLL NUMBERS ──────────────────────────────────────────

  /** Numbers the section's ENROLLED students 1, 2, 3 …; returns how many were numbered. */
  async renumberSection(
    input: RenumberSectionRollNumbersInput,
    access: InstituteReadAccess,
  ): Promise<number> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();

    const result = await this.repository.renumberSection(
      tenantId,
      { ...input, actorId },
      this.rollNumberRules(access),
    );
    switch (result.kind) {
      case 'year_not_found':
        throw new BusinessException(ErrorCode.ACADEMIC_YEAR_NOT_FOUND, 'Academic year not found');
      case 'section_not_found':
        throw new BusinessException(ErrorCode.SECTION_NOT_FOUND, 'Section not found');
      case 'taken':
        throw new BusinessException(
          ErrorCode.ROLL_NUMBER_TAKEN,
          'A roll number in this section was given meanwhile; nothing was renumbered',
        );
      case 'ok':
        this.logger.log(
          `Section ${input.sectionId} renumbered (${input.order}): ${result.numbered} students`,
        );
        return result.numbered;
    }
  }

  async updateRollNumber(
    input: UpdateStudentRollNumberInput,
    access: InstituteReadAccess,
  ): Promise<StudentAcademicHistoryRecord> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();
    const rollNumber = parseRollNumber(input.rollNumber ?? null);

    const result = await this.repository.updateRollNumber(
      tenantId,
      {
        studentAcademicId: input.studentAcademicId,
        rollNumber,
        version: input.version,
        actorId,
      },
      this.rollNumberRules(access),
    );
    switch (result.kind) {
      case 'not_found':
        return this.throwAcademicNotFound();
      case 'version_mismatch':
        throw new BusinessException(
          ErrorCode.CONCURRENT_MODIFICATION,
          'The year record was changed meanwhile; reload it and try again',
        );
      case 'taken':
        throw new BusinessException(
          ErrorCode.ROLL_NUMBER_TAKEN,
          `Roll number ${rollNumber} is held by another student of the section`,
          result.holderStudentProfileId
            ? { holderStudentProfileId: result.holderStudentProfileId }
            : {},
        );
      case 'ok':
        return result.record;
    }
  }

  /** Who may change numbers in a section: the caller's row condition, then the year. */
  private rollNumberRules(access: InstituteReadAccess): RollNumberRules {
    return {
      assertMayChange: (place) => {
        const record = subject('Student', {
          tenantId: access.user.tenantId,
          sectionId: place.sectionId,
          standardId: place.standardId,
          academicYearId: place.academicYearId,
          ...(place.student && {
            id: place.student.id,
            userId: place.student.userId,
            membershipId: place.student.membershipId,
          }),
        });
        if (!access.ability.can('update', record)) {
          throw new BusinessException(
            ErrorCode.FORBIDDEN,
            "Not allowed to change this section's roll numbers",
          );
        }
        if (!ROLL_NUMBER_YEAR_STATUSES.has(place.academicYearStatus)) {
          throw new BusinessException(
            ErrorCode.ACADEMIC_YEAR_CLOSED,
            'Roll numbers can change only in the active or a planned academic year',
          );
        }
      },
    };
  }

  // ── PRIVATE HELPERS ───────────────────────────────────────

  private throwAcademicNotFound(): never {
    throw new BusinessException(
      ErrorCode.STUDENT_ACADEMIC_NOT_FOUND,
      'Student academic record not found',
    );
  }

  private throwClassLookupFailure(failure: ClassLookupFailure): never {
    if (failure.kind === 'standard_not_found') {
      throw new BusinessException(
        ErrorCode.STANDARD_NOT_FOUND,
        'Standard not found in this academic year',
      );
    }
    throw new BusinessException(ErrorCode.SECTION_NOT_FOUND, 'Section not found');
  }

  /** Called after the placement's transaction committed, with the counts it read under the lock. */
  private warnIfOptimalReached(tenantId: string, strength: SectionStrengthChange | null): void {
    emitSectionCapacityWarning(
      (pattern, payload) => this.eventBus.emit(pattern, payload),
      tenantId,
      strength,
    );
  }
}

/** Trimmed; blank removes the number. */
function parseRollNumber(raw: string | null): string | null {
  const value = raw?.trim() ?? '';
  if (value === '') return null;
  if (!ROLL_NUMBER_PATTERN.test(value)) {
    throw new BusinessException(
      ErrorCode.VALIDATION_FAILED,
      'A roll number is 1 to 10 letters and digits',
    );
  }
  return value;
}
