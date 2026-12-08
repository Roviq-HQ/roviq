import { Inject, Injectable } from '@nestjs/common';
import {
  type AppAbility,
  type InstituteContext,
  isValidDateRange,
  type UserIdentifierType,
} from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  guardianProfilesLive,
  studentAcademicsLive,
  studentGuardianLinksLive,
  studentProfilesLive,
  uniqueViolationConstraint,
  userIdentifiers,
  userIdentifiersLive,
  withTenant,
} from '@roviq/database';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { activeAcademicYearIds, studentReadPredicate } from '../student-read-predicate.ts';
import {
  type IdentifierStudent,
  type SetIdentifierData,
  type SetIdentifierResult,
  type StudentIdentifierRecord,
  StudentIdentifierRepository,
} from './student-identifier.repository.ts';

const SAME_NUMBER_INDEX = 'uq_identifier_tenant_hash';

const returned = {
  id: userIdentifiers.id,
  type: userIdentifiers.type,
  valueMasked: userIdentifiers.valueMasked,
  valuePlain: userIdentifiers.valuePlain,
  isVerified: userIdentifiers.isVerified,
  issuingAuthority: userIdentifiers.issuingAuthority,
  validFrom: userIdentifiers.validFrom,
  validTo: userIdentifiers.validTo,
  updatedAt: userIdentifiers.updatedAt,
} as const;

@Injectable()
export class StudentIdentifierDrizzleRepository extends StudentIdentifierRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findStudent(
    ctx: InstituteContext,
    studentProfileId: string,
    ability: AppAbility,
  ): Promise<IdentifierStudent | null> {
    return withTenant(this.db, ctx, async (tx) => {
      const [row] = await tx
        .select({
          id: studentProfilesLive.id,
          tenantId: studentProfilesLive.tenantId,
          userId: studentProfilesLive.userId,
          membershipId: studentProfilesLive.membershipId,
          sectionId: studentAcademicsLive.sectionId,
          standardId: studentAcademicsLive.standardId,
          academicYearId: studentAcademicsLive.academicYearId,
        })
        .from(studentProfilesLive)
        .leftJoin(
          studentAcademicsLive,
          and(
            eq(studentAcademicsLive.studentProfileId, studentProfilesLive.id),
            inArray(studentAcademicsLive.academicYearId, activeAcademicYearIds()),
          ),
        )
        .where(
          and(
            eq(studentProfilesLive.tenantId, ctx.tenantId),
            eq(studentProfilesLive.id, studentProfileId),
            studentReadPredicate(ability, null),
          ),
        )
        .limit(1);
      if (!row) return null;
      // In an impersonation session the real person counts too.
      const callers = [ctx.userId, ...(ctx.impersonatorId ? [ctx.impersonatorId] : [])];
      if (callers.includes(row.userId)) return { row, callerIsFamily: true };
      const links = await tx
        .select({ id: studentGuardianLinksLive.id })
        .from(studentGuardianLinksLive)
        .innerJoin(
          guardianProfilesLive,
          eq(guardianProfilesLive.id, studentGuardianLinksLive.guardianProfileId),
        )
        .where(
          and(
            eq(studentGuardianLinksLive.studentProfileId, studentProfileId),
            inArray(guardianProfilesLive.userId, callers),
          ),
        )
        .limit(1);
      return { row, callerIsFamily: links.length > 0 };
    });
  }

  async list(ctx: InstituteContext, userId: string): Promise<StudentIdentifierRecord[]> {
    return withTenant(this.db, ctx, (tx) =>
      tx
        .select({
          id: userIdentifiersLive.id,
          type: userIdentifiersLive.type,
          valueMasked: userIdentifiersLive.valueMasked,
          valuePlain: userIdentifiersLive.valuePlain,
          isVerified: userIdentifiersLive.isVerified,
          issuingAuthority: userIdentifiersLive.issuingAuthority,
          validFrom: userIdentifiersLive.validFrom,
          validTo: userIdentifiersLive.validTo,
          updatedAt: userIdentifiersLive.updatedAt,
        })
        .from(userIdentifiersLive)
        .where(
          and(
            eq(userIdentifiersLive.tenantId, ctx.tenantId),
            eq(userIdentifiersLive.userId, userId),
          ),
        )
        .orderBy(asc(userIdentifiersLive.type)),
    );
  }

  async set(ctx: InstituteContext, data: SetIdentifierData): Promise<SetIdentifierResult> {
    const { tenantId, userId: actorId } = ctx;
    const { userId, type } = data;
    const { issuingAuthority, validFrom, validTo, refusedAadhaarHash, refusedApaar } = data;
    try {
      return await withTenant(this.db, ctx, async (tx): Promise<SetIdentifierResult> => {
        // Two requests for one type wait for each other: both would find no row to replace, and
        // two that swap numbers would wait on each other's unique key. Aadhaar and APAAR share
        // the lock, because each is compared with the other; one lock, so no order to keep.
        const lockType = type === 'APAAR' ? 'AADHAAR' : type;
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`identifier:${tenantId}:${lockType}`}, 0))`,
        );
        if (refusedAadhaarHash) {
          const [same] = await tx
            .select({ id: userIdentifiersLive.id })
            .from(userIdentifiersLive)
            .where(
              and(
                eq(userIdentifiersLive.tenantId, tenantId),
                eq(userIdentifiersLive.type, 'AADHAAR'),
                eq(userIdentifiersLive.valueHash, refusedAadhaarHash),
              ),
            )
            .limit(1);
          if (same) return { kind: 'sensitive' };
        }
        if (refusedApaar) {
          // Compared here: as a parameter the Aadhaar would reach the database readable.
          const apaars = await tx
            .select({ value: userIdentifiersLive.valuePlain })
            .from(userIdentifiersLive)
            .where(
              and(
                eq(userIdentifiersLive.tenantId, tenantId),
                eq(userIdentifiersLive.type, 'APAAR'),
                eq(sql`right(${userIdentifiersLive.valuePlain}, 4)`, refusedApaar.slice(-4)),
              ),
            );
          if (apaars.some(({ value }) => value === refusedApaar)) return { kind: 'sensitive' };
        }
        const [stored] = await tx
          .select({
            id: userIdentifiersLive.id,
            issuingAuthority: userIdentifiersLive.issuingAuthority,
            validFrom: userIdentifiersLive.validFrom,
            validTo: userIdentifiersLive.validTo,
          })
          .from(userIdentifiersLive)
          .where(
            and(
              eq(userIdentifiersLive.tenantId, tenantId),
              eq(userIdentifiersLive.userId, userId),
              eq(userIdentifiersLive.type, type),
            ),
          );
        const kept = <T>(given: T | undefined, before: T | undefined): T | null =>
          given === undefined ? (before ?? null) : given;
        const values = {
          ...data.value,
          issuingAuthority: kept(issuingAuthority, stored?.issuingAuthority),
          validFrom: kept(validFrom, stored?.validFrom),
          validTo: kept(validTo, stored?.validTo),
          updatedBy: actorId,
        };
        if (
          values.validFrom &&
          values.validTo &&
          !isValidDateRange(values.validFrom, values.validTo)
        ) {
          return { kind: 'dates_reversed' };
        }
        // A removal takes no lock: the row may be gone by now, and then it is a first number.
        if (stored) {
          const [replaced] = await tx
            .update(userIdentifiers)
            .set({
              ...values,
              isVerified: false,
              verifiedAt: null,
              verifiedBy: null,
              version: sql`${userIdentifiers.version} + 1`,
            })
            .where(and(eq(userIdentifiers.id, stored.id), isNull(userIdentifiers.deletedAt)))
            .returning(returned);
          if (replaced) return { kind: 'ok', row: replaced };
        }
        const [inserted] = await tx
          .insert(userIdentifiers)
          .values({ ...values, tenantId, userId, type, createdBy: actorId })
          .returning(returned);
        return { kind: 'ok', row: inserted };
      });
    } catch (error) {
      if (uniqueViolationConstraint(error) === SAME_NUMBER_INDEX) return { kind: 'duplicate' };
      throw error;
    }
  }

  async remove(ctx: InstituteContext, userId: string, type: UserIdentifierType): Promise<boolean> {
    const rows = await withTenant(this.db, ctx, (tx) =>
      tx
        .update(userIdentifiers)
        .set({
          // In the same statement: no removed row ever holds a number.
          valueEncrypted: null,
          keyVersion: null,
          valueHash: null,
          valueMasked: null,
          valuePlain: null,
          deletedAt: new Date(),
          deletedBy: ctx.userId,
          updatedBy: ctx.userId,
          version: sql`${userIdentifiers.version} + 1`,
        })
        .where(
          and(
            eq(userIdentifiers.tenantId, ctx.tenantId),
            eq(userIdentifiers.userId, userId),
            eq(userIdentifiers.type, type),
            isNull(userIdentifiers.deletedAt),
          ),
        )
        .returning({ id: userIdentifiers.id }),
    );
    return rows.length > 0;
  }
}
