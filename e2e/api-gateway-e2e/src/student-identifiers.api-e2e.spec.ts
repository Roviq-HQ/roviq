/**
 * Identity numbers of a student through the real stack: staff set one, only the mask comes back,
 * another institute cannot reach it, and the student cannot set one.
 *
 * Rules, roles and races: `student-identifier.integration.spec.ts`.
 */
import { ErrorCode } from '@roviq/common-types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_IDS } from '../../shared/seed-fixtures';
import {
  loginAsInstituteAdmin,
  loginAsInstituteAdminSecondInstitute,
  loginAsStudent,
} from './helpers/auth';
import { gql } from './helpers/gql-client';

const AADHAAR = '999941057058';
const studentProfileId = SEED_IDS.STUDENT_PROFILE_1;

const SET = `mutation Set($input: SetStudentIdentifierInput!) {
  setStudentIdentifier(input: $input) { type displayValue isSensitive }
}`;
const LIST = `query List($id: ID!) {
  listStudentIdentifiers(studentProfileId: $id) { type displayValue }
}`;
const REMOVE = `mutation Remove($id: ID!) {
  removeStudentIdentifier(studentProfileId: $id, type: AADHAAR)
}`;

describe('Student identity numbers E2E', () => {
  let admin: string;
  let secondInstitute: string;
  let student: string;

  const input = { studentProfileId, type: 'AADHAAR', identityNumber: AADHAAR };

  beforeAll(async () => {
    admin = (await loginAsInstituteAdmin()).accessToken;
    secondInstitute = (await loginAsInstituteAdminSecondInstitute()).accessToken;
    student = (await loginAsStudent()).accessToken;
  });

  afterAll(async () => {
    await gql(REMOVE, { id: studentProfileId }, admin);
  });

  it('should set a number and read back its mask only', async () => {
    const set = await gql<{ setStudentIdentifier: unknown }>(SET, { input }, admin);
    expect(set.errors).toBeUndefined();
    expect(set.data?.setStudentIdentifier).toEqual({
      type: 'AADHAAR',
      displayValue: 'XXXX-XXXX-7058',
      isSensitive: true,
    });
    const list = await gql<{ listStudentIdentifiers: { type: string; displayValue: string }[] }>(
      LIST,
      { id: studentProfileId },
      admin,
    );
    expect(list.data?.listStudentIdentifiers).toContainEqual({
      type: 'AADHAAR',
      displayValue: 'XXXX-XXXX-7058',
    });
    expect(JSON.stringify([set, list])).not.toContain(AADHAAR);
  });

  it("should refuse another institute's student", async () => {
    for (const res of [
      await gql(SET, { input }, secondInstitute),
      await gql(LIST, { id: studentProfileId }, secondInstitute),
      await gql(REMOVE, { id: studentProfileId }, secondInstitute),
    ]) {
      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.STUDENT_NOT_FOUND);
    }
  });

  it('should refuse the student', async () => {
    const res = await gql(SET, { input }, student);
    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
  });
});
