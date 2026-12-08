import { type DrizzleDB, studentGuardianLinks } from '@roviq/database';
import {
  findParentRoleId,
  guardianLinkValues,
  insertGuardianMembership,
  insertGuardianProfile,
  lockGuardian,
} from '../../guardian/repositories/guardian-rows.ts';
import { type AdmitStudentData, type AdmitStudentResult, admitStudent } from './admit-student.ts';
import type { AdmittedGuardianData } from './types.ts';

export type AdmitWithGuardianResult =
  | Exclude<AdmitStudentResult, { kind: 'ok' }>
  | { kind: 'guardian_not_found' | 'parent_role_not_found' }
  | (Extract<AdmitStudentResult, { kind: 'ok' }> & { guardianProfileId: string });

/**
 * A new student together with their guardian and the link between them. Run inside one
 * `withTenant` transaction. Every refusal comes before the first write.
 */
export async function admitWithGuardian(
  tx: DrizzleDB,
  student: AdmitStudentData,
  guardian: AdmittedGuardianData,
): Promise<AdmitWithGuardianResult> {
  const { tenantId, actorId } = student;
  const prepared = await prepareGuardian(tx, student, guardian);
  if (prepared.kind !== 'ok') return prepared;

  const admitted = await admitStudent(tx, student);
  if (admitted.kind !== 'ok') return admitted;

  const guardianProfileId = await prepared.write();
  await tx.insert(studentGuardianLinks).values(
    guardianLinkValues({
      tenantId,
      actorId,
      studentProfileId: admitted.studentProfileId,
      guardianProfileId,
      relationship: guardian.relationship,
      isPrimaryContact: guardian.isPrimaryContact,
      isEmergencyContact: false,
      canPickup: true,
      livesWith: true,
    }),
  );
  return { ...admitted, guardianProfileId };
}

type PreparedGuardian =
  | { kind: 'guardian_not_found' | 'parent_role_not_found' }
  | { kind: 'ok'; write: () => Promise<string> };

/** Checks the guardian; `write` answers the guardian's profile id, making it when it is new. */
async function prepareGuardian(
  tx: DrizzleDB,
  { tenantId, actorId }: AdmitStudentData,
  guardian: AdmittedGuardianData,
): Promise<PreparedGuardian> {
  if (guardian.kind === 'existing') {
    const { guardianProfileId } = guardian;
    return (await lockGuardian(tx, guardianProfileId))
      ? { kind: 'ok', write: async () => guardianProfileId }
      : { kind: 'guardian_not_found' };
  }
  const roleId = await findParentRoleId(tx, tenantId);
  if (!roleId) return { kind: 'parent_role_not_found' };
  const { userId, profile, occupation, organization, educationLevel } = guardian;
  return {
    kind: 'ok',
    write: async () => {
      const membershipId = await insertGuardianMembership(tx, {
        tenantId,
        userId,
        roleId,
        actorId,
        profile,
      });
      const row = await insertGuardianProfile(tx, {
        tenantId,
        userId,
        membershipId,
        occupation,
        organization,
        educationLevel,
        actorId,
      });
      return row.id;
    },
  };
}
