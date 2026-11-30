import {
  type DrizzleDB,
  memberships,
  studentProfilesLive,
  tenantUserProfilesLive,
} from '@roviq/database';
import { and, eq, inArray } from 'drizzle-orm';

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

/** Names by student profile id. */
export async function loadStudents(
  tx: DrizzleDB,
  studentIds: string[],
): Promise<Map<string, PersonRecord>> {
  if (studentIds.length === 0) return new Map();
  const rows = await tx
    .select({
      studentId: studentProfilesLive.id,
      firstName: tenantUserProfilesLive.firstName,
      lastName: tenantUserProfilesLive.lastName,
      admissionNumber: studentProfilesLive.admissionNumber,
    })
    .from(studentProfilesLive)
    .innerJoin(
      tenantUserProfilesLive,
      and(
        eq(tenantUserProfilesLive.userId, studentProfilesLive.userId),
        eq(tenantUserProfilesLive.tenantId, studentProfilesLive.tenantId),
      ),
    )
    .where(inArray(studentProfilesLive.id, [...new Set(studentIds)]));
  return new Map(rows.map(({ studentId, ...person }) => [studentId, person]));
}
