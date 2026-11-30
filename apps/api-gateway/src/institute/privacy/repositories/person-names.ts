import {
  type DrizzleDB,
  memberships,
  studentProfiles,
  studentProfilesLive,
  tenantUserProfiles,
  tenantUserProfilesLive,
} from '@roviq/database';
import { and, eq, inArray, isNull } from 'drizzle-orm';

export interface PersonRecord {
  firstName: Record<string, string>;
  lastName: Record<string, string> | null;
  admissionNumber: string | null;
}

/** Names by membership id, the members who left included. */
export async function loadMembers(
  tx: DrizzleDB,
  membershipIds: string[],
): Promise<Map<string, PersonRecord>> {
  if (membershipIds.length === 0) return new Map();
  const rows = await tx
    .select({
      membershipId: memberships.id,
      firstName: tenantUserProfilesLive.firstName,
      lastName: tenantUserProfilesLive.lastName,
      admissionNumber: studentProfilesLive.admissionNumber,
    })
    .from(memberships) // allow-base-read: a record keeps the name of a member who has left
    .innerJoin(
      tenantUserProfilesLive,
      and(
        eq(tenantUserProfilesLive.userId, memberships.userId),
        eq(tenantUserProfilesLive.tenantId, memberships.tenantId),
      ),
    )
    .leftJoin(studentProfilesLive, eq(studentProfilesLive.membershipId, memberships.id))
    .where(inArray(memberships.id, [...new Set(membershipIds)]));
  return new Map(rows.map(({ membershipId, ...person }) => [membershipId, person]));
}

/** Names by student profile id; with `deleted`, also of a student who was deleted. */
export async function loadStudents(
  tx: DrizzleDB,
  studentIds: string[],
  { deleted = false }: { deleted?: boolean } = {},
): Promise<Map<string, PersonRecord>> {
  if (studentIds.length === 0) return new Map();
  const rows = await tx
    .select({
      studentId: studentProfiles.id,
      firstName: tenantUserProfiles.firstName,
      lastName: tenantUserProfiles.lastName,
      admissionNumber: studentProfiles.admissionNumber,
    })
    .from(studentProfiles) // allow-base-read: the live filter is below unless it is turned off
    .innerJoin(
      tenantUserProfiles, // allow-base-read: as above
      and(
        eq(tenantUserProfiles.userId, studentProfiles.userId),
        eq(tenantUserProfiles.tenantId, studentProfiles.tenantId),
      ),
    )
    .where(
      and(
        inArray(studentProfiles.id, [...new Set(studentIds)]),
        deleted
          ? undefined
          : and(isNull(studentProfiles.deletedAt), isNull(tenantUserProfiles.deletedAt)),
      ),
    );
  return new Map(rows.map(({ studentId, ...person }) => [studentId, person]));
}
