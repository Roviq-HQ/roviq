import { Inject, Injectable } from '@nestjs/common';
import type { AppAbility, InstituteContext, UserIdentifierType } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  guardianProfilesLive,
  studentGuardianLinksLive,
  studentProfilesLive,
  uniqueViolationConstraint,
  userIdentifiers,
  userIdentifiersLive,
  withTenant,
} from '@roviq/database';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { studentReadPredicate } from '../student-read-predicate';
import {
  type IdentifierStudent,
  type SetIdentifierData,
  type SetIdentifierResult,
  type StudentIdentifierRecord,
  StudentIdentifierRepository,
} from './student-identifier.repository';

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
      const [student] = await tx
        .select({ userId: studentProfilesLive.userId })
        .from(studentProfilesLive)
        .where(
          and(
            eq(studentProfilesLive.tenantId, ctx.tenantId),
            eq(studentProfilesLive.id, studentProfileId),
            studentReadPredicate(ability, null),
          ),
        )
        .limit(1);
      if (!student) return null;
      if (student.userId === ctx.userId) return { userId: student.userId, callerIsFamily: true };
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
            eq(guardianProfilesLive.userId, ctx.userId),
          ),
        )
        .limit(1);
      return { userId: student.userId, callerIsFamily: links.length > 0 };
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
    const values = {
      ...data.value,
      issuingAuthority: data.issuingAuthority,
      validFrom: data.validFrom,
      validTo: data.validTo,
      updatedBy: actorId,
    };
    try {
      const row = await withTenant(this.db, ctx, async (tx) => {
        // Two requests for one type wait for each other: both would find no row to replace, and
        // two that swap numbers would wait on each other's unique key.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`identifier:${tenantId}:${type}`}, 0))`,
        );
        const [replaced] = await tx
          .update(userIdentifiers)
          .set({
            ...values,
            isVerified: false,
            verifiedAt: null,
            verifiedBy: null,
            version: sql`${userIdentifiers.version} + 1`,
          })
          .where(
            and(
              eq(userIdentifiers.tenantId, tenantId),
              eq(userIdentifiers.userId, userId),
              eq(userIdentifiers.type, type),
              isNull(userIdentifiers.deletedAt),
            ),
          )
          .returning(returned);
        if (replaced) return replaced;
        const [inserted] = await tx
          .insert(userIdentifiers)
          .values({ ...values, tenantId, userId, type, createdBy: actorId })
          .returning(returned);
        return inserted;
      });
      return { kind: 'ok', row };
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
