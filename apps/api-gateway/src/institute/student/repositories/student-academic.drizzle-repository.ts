import { Inject, Injectable } from '@nestjs/common';
import { AcademicStatus, Gender, PromotionStatus, RollNumberOrder } from '@roviq/common-types';
import {
  academicYearsLive,
  attendanceEntriesLive,
  attendanceSessionsLive,
  coScholasticAssessmentsLive,
  DRIZZLE_DB,
  type DrizzleDB,
  examMarksLive,
  examSchedulesLive,
  examsLive,
  examTermsLive,
  examTopicAssessmentsLive,
  institutesLive,
  mkInstituteCtx,
  numericTextOrder,
  ROLL_NUMBER_UNIQUE_INDEX,
  reportCardInstancesLive,
  sectionsLive,
  standardsLive,
  studentAcademics,
  studentAcademicsLive,
  studentProfilesLive,
  tenantUserProfilesLive,
  uniqueViolationConstraint,
  withTenant,
} from '@roviq/database';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from 'drizzle-orm';
import { findClassInYear } from './class-lookup.ts';
import {
  findRollNumberHolder,
  nextRollNumber,
  sectionHasRollNumbers,
  setRollNumberSequence,
} from './roll-number.ts';
import { lockSectionForPlacement, strengthChange } from './section-strength.ts';
import { StudentAcademicRepository } from './student-academic.repository.ts';
import type {
  ChangeClassData,
  ChangeClassResult,
  ChangeSectionData,
  ChangeSectionResult,
  ClassChangeRecord,
  ClassChangeRules,
  EnrolTargetData,
  EnrolTargetResult,
  PlacementResult,
  PromotionDecisionData,
  PromotionDecisionResult,
  RemoveFromYearResult,
  RenumberSectionData,
  RenumberSectionResult,
  RollNumberRules,
  StudentAcademicHistoryRecord,
  UpdateRollNumberData,
  UpdateRollNumberResult,
} from './types.ts';

const ORIGIN = 'service:student-academic';

@Injectable()
export class StudentAcademicDrizzleRepository extends StudentAcademicRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  listHistory(tenantId: string, studentProfileId: string): Promise<StudentAcademicHistoryRecord[]> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), (tx) =>
      this.historyQuery(tx)
        .where(eq(studentAcademicsLive.studentProfileId, studentProfileId))
        .orderBy(desc(academicYearsLive.startDate)),
    );
  }

  private historyQuery(tx: DrizzleDB) {
    return tx
      .select({
        id: studentAcademicsLive.id,
        studentProfileId: studentAcademicsLive.studentProfileId,
        academicYearId: studentAcademicsLive.academicYearId,
        academicYearLabel: academicYearsLive.label,
        isCurrentYear: academicYearsLive.isActive,
        standardId: studentAcademicsLive.standardId,
        standardName: standardsLive.name,
        sectionId: studentAcademicsLive.sectionId,
        sectionName: sectionsLive.name,
        rollNumber: studentAcademicsLive.rollNumber,
        promotionStatus: studentAcademicsLive.promotionStatus,
        version: studentAcademicsLive.version,
        createdAt: studentAcademicsLive.createdAt,
        updatedAt: studentAcademicsLive.updatedAt,
      })
      .from(studentAcademicsLive)
      .innerJoin(academicYearsLive, eq(academicYearsLive.id, studentAcademicsLive.academicYearId))
      .leftJoin(standardsLive, eq(standardsLive.id, studentAcademicsLive.standardId))
      .leftJoin(sectionsLive, eq(sectionsLive.id, studentAcademicsLive.sectionId));
  }

  checkEnrolTarget(tenantId: string, data: EnrolTargetData): Promise<EnrolTargetResult> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      const [student] = await tx
        .select({ id: studentProfilesLive.id })
        .from(studentProfilesLive)
        .where(eq(studentProfilesLive.id, data.studentProfileId))
        .limit(1);
      if (!student) return { kind: 'student_not_found' };

      const [year] = await tx
        .select({ id: academicYearsLive.id })
        .from(academicYearsLive)
        .where(eq(academicYearsLive.id, data.academicYearId))
        .limit(1);
      if (!year) return { kind: 'year_not_found' };

      const placement = await findClassInYear(
        tx,
        data.academicYearId,
        data.standardId,
        data.sectionId,
      );
      return placement.kind === 'ok' ? { kind: 'ok' } : placement;
    });
  }

  async createPlacement(
    tenantId: string,
    data: EnrolTargetData & { actorId: string },
    rules: Pick<ClassChangeRules, 'capacityOverride'>,
  ): Promise<PlacementResult> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      const locked = await lockSectionForPlacement(tx, data.sectionId);
      if (!locked) return { kind: 'section_not_found' };
      const capacityOverrideReason = rules.capacityOverride(locked);
      const rows = await tx
        .insert(studentAcademics)
        .values({
          studentProfileId: data.studentProfileId,
          academicYearId: data.academicYearId,
          standardId: data.standardId,
          sectionId: data.sectionId,
          capacityOverrideReason,
          tenantId,
          createdBy: data.actorId,
          updatedBy: data.actorId,
        })
        .onConflictDoNothing({
          target: [studentAcademics.studentProfileId, studentAcademics.academicYearId],
          where: sql`${studentAcademics.deletedAt} IS NULL`,
        })
        .returning({ id: studentAcademics.id });
      if (!rows[0]) return { kind: 'already_enrolled' };

      return { kind: 'ok', id: rows[0].id, strength: await strengthChange(tx, locked) };
    });
  }

  changeSection(
    tenantId: string,
    data: ChangeSectionData,
    rules: Pick<ClassChangeRules, 'capacityOverride'>,
  ): Promise<ChangeSectionResult> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      // The placement row first, then the sections: the same order as every other placement write.
      const row = await this.lockPlacement(tx, data.studentAcademicId);
      if (!row) return { kind: 'academic_not_found' };

      const placement = await findClassInYear(
        tx,
        row.academicYearId,
        row.standardId,
        data.sectionId,
      );
      if (placement.kind !== 'ok') return placement;

      const locked = await lockSectionForPlacement(tx, data.sectionId, [row.sectionId]);
      if (!locked) return { kind: 'section_not_found' };
      const capacityOverrideReason = rules.capacityOverride(locked);
      const roll =
        data.sectionId === row.sectionId
          ? {}
          : { rollNumber: await this.rollNumberInNewSection(tx, tenantId, row, data.sectionId) };

      await tx
        .update(studentAcademics)
        .set({
          sectionId: data.sectionId,
          ...roll,
          capacityOverrideReason,
          updatedBy: data.actorId,
        })
        .where(eq(studentAcademics.id, row.id));
      return { kind: 'ok', row, strength: await strengthChange(tx, locked) };
    });
  }

  changeClass(
    tenantId: string,
    data: ChangeClassData,
    rules: ClassChangeRules,
  ): Promise<ChangeClassResult> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      const row = await this.lockPlacement(tx, data.studentAcademicId);
      if (!row) return { kind: 'academic_not_found' };

      const placement = await findClassInYear(
        tx,
        row.academicYearId,
        data.standardId,
        data.sectionId,
      );
      if (placement.kind !== 'ok') return placement;

      rules.assertPlacementChanges(row);

      const locked = await lockSectionForPlacement(tx, data.sectionId, [row.sectionId]);
      if (!locked) return { kind: 'section_not_found' };
      const capacityOverrideReason = rules.capacityOverride(locked);
      const rollNumber = await this.rollNumberInNewSection(tx, tenantId, row, data.sectionId);

      await tx
        .update(studentAcademics)
        .set({
          standardId: data.standardId,
          sectionId: data.sectionId,
          rollNumber,
          capacityOverrideReason,
          updatedBy: data.actorId,
          updatedAt: new Date(),
          version: sql`${studentAcademics.version} + 1`,
        })
        .where(and(eq(studentAcademics.id, row.id), isNull(studentAcademics.deletedAt)));

      await this.alignPreviousYearResult(
        tx,
        row,
        { id: data.standardId, numericOrder: placement.numericOrder },
        data.actorId,
        rules,
      );
      return { kind: 'ok', row, strength: await strengthChange(tx, locked) };
    });
  }

  /**
   * A student moving in takes the next number only when the section's students have numbers;
   * otherwise none, so an unnumbered section stays unnumbered. Call with the section locked.
   */
  private async rollNumberInNewSection(
    tx: DrizzleDB,
    tenantId: string,
    row: ClassChangeRecord,
    sectionId: string,
  ): Promise<string | null> {
    const place = { sectionId, academicYearId: row.academicYearId };
    if (!(await sectionHasRollNumbers(tx, place, row.id))) return null;
    return nextRollNumber(tx, tenantId, sectionId, row.academicYearId);
  }

  private async lockPlacement(
    tx: DrizzleDB,
    studentAcademicId: string,
  ): Promise<ClassChangeRecord | null> {
    const [row] = await tx
      .select({
        id: studentAcademicsLive.id,
        studentProfileId: studentAcademicsLive.studentProfileId,
        academicYearId: studentAcademicsLive.academicYearId,
        standardId: studentAcademicsLive.standardId,
        sectionId: studentAcademicsLive.sectionId,
      })
      .from(studentAcademicsLive)
      .where(eq(studentAcademicsLive.id, studentAcademicId))
      .limit(1)
      .for('no key update');
    return row ?? null;
  }

  private async alignPreviousYearResult(
    tx: DrizzleDB,
    row: { studentProfileId: string; academicYearId: string },
    newStandard: { id: string; numericOrder: number },
    actorId: string,
    rules: ClassChangeRules,
  ): Promise<void> {
    const thisYearStart = tx
      .select({ startDate: academicYearsLive.startDate })
      .from(academicYearsLive)
      .where(eq(academicYearsLive.id, row.academicYearId));
    const [previous] = await tx
      .select({
        id: studentAcademicsLive.id,
        promotionStatus: studentAcademicsLive.promotionStatus,
        numericOrder: standardsLive.numericOrder,
      })
      .from(studentAcademicsLive)
      .innerJoin(academicYearsLive, eq(academicYearsLive.id, studentAcademicsLive.academicYearId))
      .innerJoin(standardsLive, eq(standardsLive.id, studentAcademicsLive.standardId))
      .where(
        and(
          eq(studentAcademicsLive.studentProfileId, row.studentProfileId),
          lt(academicYearsLive.startDate, thisYearStart),
        ),
      )
      .orderBy(desc(academicYearsLive.startDate))
      .limit(1);
    if (!previous) return;
    const result = rules.previousYearResult(previous, newStandard);
    if (!result) return;

    await tx
      .update(studentAcademics)
      .set({
        promotionStatus: result.promotionStatus,
        promotedToStandardId: result.promotedToStandardId,
        updatedBy: actorId,
        updatedAt: new Date(),
        version: sql`${studentAcademics.version} + 1`,
      })
      .where(and(eq(studentAcademics.id, previous.id), isNull(studentAcademics.deletedAt)));
  }

  removeFromYear(
    tenantId: string,
    studentAcademicId: string,
    actorId: string,
  ): Promise<RemoveFromYearResult> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      const [row] = await tx
        .select({
          id: studentAcademicsLive.id,
          studentProfileId: studentAcademicsLive.studentProfileId,
          academicYearId: studentAcademicsLive.academicYearId,
          sectionId: studentAcademicsLive.sectionId,
          membershipId: studentProfilesLive.membershipId,
        })
        .from(studentAcademicsLive)
        .innerJoin(
          studentProfilesLive,
          eq(studentProfilesLive.id, studentAcademicsLive.studentProfileId),
        )
        .where(eq(studentAcademicsLive.id, studentAcademicId))
        .limit(1);
      if (!row) return { kind: 'not_found' };

      if (await this.hasRecordsInYear(tx, row)) return { kind: 'has_records' };

      const now = new Date();
      await tx
        .update(studentAcademics)
        .set({
          deletedAt: now,
          deletedBy: actorId,
          updatedAt: now,
          updatedBy: actorId,
          version: sql`${studentAcademics.version} + 1`,
        })
        .where(and(eq(studentAcademics.id, row.id), isNull(studentAcademics.deletedAt)));
      return { kind: 'removed', row };
    });
  }

  /** Marks, attendance and assessments point at the membership; report cards at the profile. */
  private async hasRecordsInYear(
    tx: DrizzleDB,
    row: { studentProfileId: string; membershipId: string; academicYearId: string },
  ): Promise<boolean> {
    const yearExams = tx
      .select({ id: examSchedulesLive.id })
      .from(examSchedulesLive)
      .innerJoin(examsLive, eq(examsLive.id, examSchedulesLive.examId))
      .where(eq(examsLive.academicYearId, row.academicYearId));
    const [hit] = await tx
      .select({ id: studentProfilesLive.id })
      .from(studentProfilesLive)
      .where(
        and(
          eq(studentProfilesLive.id, row.studentProfileId),
          or(
            exists(
              tx
                .select({ one: sql`1` })
                .from(attendanceEntriesLive)
                .innerJoin(
                  attendanceSessionsLive,
                  eq(attendanceSessionsLive.id, attendanceEntriesLive.sessionId),
                )
                .where(
                  and(
                    eq(attendanceEntriesLive.studentId, row.membershipId),
                    eq(attendanceSessionsLive.academicYearId, row.academicYearId),
                  ),
                ),
            ),
            exists(
              tx
                .select({ one: sql`1` })
                .from(examMarksLive)
                .where(
                  and(
                    eq(examMarksLive.studentId, row.membershipId),
                    inArray(examMarksLive.examScheduleId, yearExams),
                  ),
                ),
            ),
            exists(
              tx
                .select({ one: sql`1` })
                .from(examTopicAssessmentsLive)
                .where(
                  and(
                    eq(examTopicAssessmentsLive.studentId, row.membershipId),
                    inArray(examTopicAssessmentsLive.examScheduleId, yearExams),
                  ),
                ),
            ),
            exists(
              tx
                .select({ one: sql`1` })
                .from(coScholasticAssessmentsLive)
                .innerJoin(
                  examTermsLive,
                  eq(examTermsLive.id, coScholasticAssessmentsLive.examTermId),
                )
                .where(
                  and(
                    eq(coScholasticAssessmentsLive.studentId, row.membershipId),
                    eq(examTermsLive.academicYearId, row.academicYearId),
                  ),
                ),
            ),
            exists(
              tx
                .select({ one: sql`1` })
                .from(reportCardInstancesLive)
                .where(
                  and(
                    eq(reportCardInstancesLive.studentProfileId, row.studentProfileId),
                    eq(reportCardInstancesLive.academicYearId, row.academicYearId),
                  ),
                ),
            ),
          ),
        ),
      )
      .limit(1);
    return hit !== undefined;
  }

  setPromotionDecisions(
    tenantId: string,
    data: PromotionDecisionData,
  ): Promise<PromotionDecisionResult> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      // Locked, so a transfer certificate cannot mark a record between the check and the write.
      const rows = await tx
        .select({ promotionStatus: studentAcademicsLive.promotionStatus })
        .from(studentAcademicsLive)
        .where(inArray(studentAcademicsLive.id, data.ids))
        .orderBy(asc(studentAcademicsLive.id))
        .for('no key update');
      if (rows.length !== data.ids.length) return { kind: 'not_found' };
      if (rows.some((row) => row.promotionStatus === PromotionStatus.TRANSFERRED)) {
        return { kind: 'locked' };
      }

      await tx
        .update(studentAcademics)
        .set({
          promotionStatus: data.status,
          ...(data.clearPromotedTo && { promotedToStandardId: null }),
          updatedBy: data.actorId,
          updatedAt: new Date(),
          version: sql`${studentAcademics.version} + 1`,
        })
        .where(inArray(studentAcademics.id, data.ids));
      return { kind: 'ok', updated: rows.length };
    });
  }

  async renumberSection(
    tenantId: string,
    data: RenumberSectionData,
    rules: RollNumberRules,
  ): Promise<RenumberSectionResult> {
    try {
      return await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
        const [year] = await tx
          .select({ id: academicYearsLive.id, status: academicYearsLive.status })
          .from(academicYearsLive)
          .where(eq(academicYearsLive.id, data.academicYearId))
          .limit(1);
        if (!year) return { kind: 'year_not_found' };

        const [section] = await tx
          .select({ id: sectionsLive.id, standardId: sectionsLive.standardId })
          .from(sectionsLive)
          .where(
            and(
              eq(sectionsLive.id, data.sectionId),
              eq(sectionsLive.academicYearId, data.academicYearId),
            ),
          )
          .limit(1);
        if (!section) return { kind: 'section_not_found' };

        rules.assertMayChange({
          sectionId: section.id,
          standardId: section.standardId,
          academicYearId: year.id,
          academicYearStatus: year.status,
          student: null,
        });

        // Placement rows before the section, the order every placement write takes them in.
        const place = and(
          eq(studentAcademicsLive.sectionId, section.id),
          eq(studentAcademicsLive.academicYearId, year.id),
        );
        await tx
          .select({ id: studentAcademicsLive.id })
          .from(studentAcademicsLive)
          .where(place)
          .orderBy(asc(studentAcademicsLive.id))
          .for('no key update');
        if (!(await lockSectionForPlacement(tx, section.id))) return { kind: 'section_not_found' };

        const ordered = await tx
          .select({ id: studentAcademicsLive.id })
          .from(studentAcademicsLive)
          .innerJoin(
            studentProfilesLive,
            eq(studentProfilesLive.id, studentAcademicsLive.studentProfileId),
          )
          .innerJoin(
            tenantUserProfilesLive,
            and(
              eq(tenantUserProfilesLive.userId, studentProfilesLive.userId),
              eq(tenantUserProfilesLive.tenantId, studentProfilesLive.tenantId),
            ),
          )
          .where(and(place, eq(studentProfilesLive.academicStatus, AcademicStatus.ENROLLED)))
          .orderBy(
            ...rollNumberOrderBy(data.order, await this.instituteLocale(tx, tenantId)),
            asc(studentAcademicsLive.id),
          );

        // Every number is cleared first: the unique index is checked row by row, so writing the
        // new numbers over the old ones would clash half-way.
        const now = new Date();
        const bump = {
          updatedBy: data.actorId,
          updatedAt: now,
          version: sql`${studentAcademics.version} + 1`,
        };
        await tx
          .update(studentAcademics)
          .set({ rollNumber: null, ...bump })
          .where(
            and(
              eq(studentAcademics.sectionId, section.id),
              eq(studentAcademics.academicYearId, year.id),
              isNull(studentAcademics.deletedAt),
              isNotNull(studentAcademics.rollNumber),
            ),
          );
        for (const [index, row] of ordered.entries()) {
          await tx
            .update(studentAcademics)
            .set({ rollNumber: String(index + 1), ...bump })
            .where(eq(studentAcademics.id, row.id));
        }
        await setRollNumberSequence(tx, tenantId, section.id, year.id, ordered.length);
        return { kind: 'ok', numbered: ordered.length };
      });
    } catch (error) {
      if (uniqueViolationConstraint(error) === ROLL_NUMBER_UNIQUE_INDEX) return { kind: 'taken' };
      throw error;
    }
  }

  async updateRollNumber(
    tenantId: string,
    data: UpdateRollNumberData,
    rules: RollNumberRules,
  ): Promise<UpdateRollNumberResult> {
    try {
      return await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
        const [row] = await tx
          .select({
            id: studentAcademicsLive.id,
            studentProfileId: studentAcademicsLive.studentProfileId,
            academicYearId: studentAcademicsLive.academicYearId,
            standardId: studentAcademicsLive.standardId,
            sectionId: studentAcademicsLive.sectionId,
            version: studentAcademicsLive.version,
          })
          .from(studentAcademicsLive)
          .where(eq(studentAcademicsLive.id, data.studentAcademicId))
          .limit(1)
          .for('no key update');
        if (!row) return { kind: 'not_found' };

        const [context] = await tx
          .select({
            academicYearStatus: academicYearsLive.status,
            userId: studentProfilesLive.userId,
            membershipId: studentProfilesLive.membershipId,
          })
          .from(academicYearsLive)
          .innerJoin(studentProfilesLive, eq(studentProfilesLive.id, row.studentProfileId))
          .where(eq(academicYearsLive.id, row.academicYearId))
          .limit(1);
        if (!context) return { kind: 'not_found' };

        rules.assertMayChange({
          sectionId: row.sectionId,
          standardId: row.standardId,
          academicYearId: row.academicYearId,
          academicYearStatus: context.academicYearStatus,
          student: {
            id: row.studentProfileId,
            userId: context.userId,
            membershipId: context.membershipId,
          },
        });
        if (row.version !== data.version) return { kind: 'version_mismatch' };

        if (!(await lockSectionForPlacement(tx, row.sectionId))) return { kind: 'not_found' };
        if (data.rollNumber !== null) {
          const holder = await findRollNumberHolder(tx, row, data.rollNumber, row.id);
          if (holder) return { kind: 'taken', holderStudentProfileId: holder.studentProfileId };
        }

        await tx
          .update(studentAcademics)
          .set({
            rollNumber: data.rollNumber,
            updatedBy: data.actorId,
            updatedAt: new Date(),
            version: sql`${studentAcademics.version} + 1`,
          })
          .where(and(eq(studentAcademics.id, row.id), isNull(studentAcademics.deletedAt)));

        const [record] = await this.historyQuery(tx)
          .where(eq(studentAcademicsLive.id, row.id))
          .limit(1);
        return { kind: 'ok', record };
      });
    } catch (error) {
      if (uniqueViolationConstraint(error) !== ROLL_NUMBER_UNIQUE_INDEX) throw error;
      return {
        kind: 'taken',
        holderStudentProfileId: await this.holderAfterClash(tenantId, data),
      };
    }
  }

  /** The student who took the number in the write that won the clash, read after it committed. */
  private holderAfterClash(tenantId: string, data: UpdateRollNumberData): Promise<string | null> {
    const { rollNumber } = data;
    if (rollNumber === null) return Promise.resolve(null);
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      const [row] = await tx
        .select({
          sectionId: studentAcademicsLive.sectionId,
          academicYearId: studentAcademicsLive.academicYearId,
        })
        .from(studentAcademicsLive)
        .where(eq(studentAcademicsLive.id, data.studentAcademicId))
        .limit(1);
      if (!row) return null;
      const holder = await findRollNumberHolder(tx, row, rollNumber, data.studentAcademicId);
      return holder?.studentProfileId ?? null;
    });
  }

  /** The institute's first language; names are compared in it. */
  private async instituteLocale(tx: DrizzleDB, tenantId: string): Promise<string> {
    const [institute] = await tx
      .select({ defaultLocale: institutesLive.defaultLocale })
      .from(institutesLive)
      .where(eq(institutesLive.id, tenantId))
      .limit(1);
    return institute?.defaultLocale ?? 'en';
  }
}

/** A name part in the institute's first language, English when it has none, compared case-blind. */
function nameKey(column: SQLWrapper, locale: string): SQL {
  return sql`lower(coalesce(${column} ->> ${locale}::text, ${column} ->> 'en', ''))`;
}

function rollNumberOrderBy(order: RollNumberOrder, locale: string): SQL[] {
  const byName = [
    nameKey(tenantUserProfilesLive.firstName, locale),
    nameKey(tenantUserProfilesLive.lastName, locale),
  ];
  switch (order) {
    case RollNumberOrder.NAME:
      return byName;
    case RollNumberOrder.ADMISSION_NUMBER:
      return numericTextOrder(studentProfilesLive.admissionNumber);
    case RollNumberOrder.GIRLS_FIRST:
      return [genderFirst(Gender.FEMALE), ...byName];
    case RollNumberOrder.BOYS_FIRST:
      return [genderFirst(Gender.MALE), ...byName];
  }
}

function genderFirst(gender: Gender): SQL {
  return sql`CASE WHEN ${eq(tenantUserProfilesLive.gender, gender)} THEN 0 ELSE 1 END`;
}
