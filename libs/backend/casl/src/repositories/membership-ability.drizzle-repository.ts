import { Inject, Injectable } from '@nestjs/common';
import { sectionSubjectKey } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  guardianProfilesLive,
  membershipsLive,
  mkInstituteCtx,
  sectionsLive,
  studentGuardianLinksLive,
  studentProfilesLive,
  timetableEntriesLive,
  timetablesLive,
  withTenant,
} from '@roviq/database';
import { and, eq, isNull } from 'drizzle-orm';
import { MembershipAbilityRepository } from './membership-ability.repository.ts';
import type { AbilitiesRecord } from './types.ts';

@Injectable()
export class MembershipAbilityDrizzleRepository extends MembershipAbilityRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  /** The institute named by the verified token: its role reads only its own rows. */
  private ctx(tenantId: string) {
    return mkInstituteCtx(tenantId, 'repository:membership-ability');
  }

  async findAbilities(membershipId: string, tenantId: string): Promise<AbilitiesRecord | null> {
    return withTenant(this.db, this.ctx(tenantId), async (tx) => {
      const result = await tx
        .select({ abilities: membershipsLive.abilities })
        .from(membershipsLive)
        .where(
          and(
            eq(membershipsLive.id, membershipId),
            eq(membershipsLive.tenantId, tenantId),
            eq(membershipsLive.status, 'ACTIVE'),
          ),
        )
        .limit(1);

      return result[0] ?? null;
    });
  }

  async findReadAssignments(membershipId: string, tenantId: string) {
    return withTenant(this.db, this.ctx(tenantId), async (tx) => {
      const sections = await tx
        .select({ id: sectionsLive.id })
        .from(sectionsLive)
        .where(
          and(eq(sectionsLive.classTeacherId, membershipId), eq(sectionsLive.tenantId, tenantId)),
        );
      const teaching = await tx
        .selectDistinct({
          id: timetableEntriesLive.sectionId,
          subjectId: timetableEntriesLive.subjectId,
        })
        .from(timetableEntriesLive)
        .innerJoin(timetablesLive, eq(timetablesLive.id, timetableEntriesLive.timetableId))
        .where(
          and(
            eq(timetableEntriesLive.teacherId, membershipId),
            eq(timetableEntriesLive.tenantId, tenantId),
            eq(timetablesLive.status, 'ACTIVE'),
          ),
        );
      const children = await tx
        .select({ id: studentGuardianLinksLive.studentProfileId })
        .from(studentGuardianLinksLive)
        .innerJoin(
          guardianProfilesLive,
          eq(guardianProfilesLive.id, studentGuardianLinksLive.guardianProfileId),
        )
        .innerJoin(
          studentProfilesLive,
          eq(studentProfilesLive.id, studentGuardianLinksLive.studentProfileId),
        )
        .where(
          and(
            eq(guardianProfilesLive.membershipId, membershipId),
            eq(studentGuardianLinksLive.tenantId, tenantId),
            eq(guardianProfilesLive.tenantId, tenantId),
            eq(studentProfilesLive.tenantId, tenantId),
            // A link whose access the institute closed gives the guardian no rule on the student.
            isNull(studentGuardianLinksLive.accessRevokedAt),
          ),
        );
      return {
        assignedSections: [...new Set([...sections, ...teaching].map((row) => row.id))],
        assignedSectionSubjects: teaching.flatMap((row) =>
          row.subjectId ? [sectionSubjectKey(row.id, row.subjectId)] : [],
        ),
        linkedStudentIds: children.map((row) => row.id),
      };
    });
  }
}
