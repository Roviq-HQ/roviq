/**
 * An erasure request through the real stack: the admin sets up what is erased, records a request
 * and approves it, the worker erases, and the register stays.
 *
 * Rules, roles, races and every row: `data-erasure*.integration.spec.ts`.
 */
import assert from 'node:assert';
import { ERASURE_ROW_KEYS, ErrorCode, RECOMMENDED_ERASURE_ROWS } from '@roviq/common-types';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_IDS } from '../../shared/seed-fixtures';
import {
  loginAsGuardian,
  loginAsInstituteAdmin,
  loginAsInstituteAdminSecondInstitute,
} from './helpers/auth';
import { gql } from './helpers/gql-client';

const REQUEST =
  'id status studentState eraseItems report { filesRemoved items { key erased kept reason } }';
const ASK = `mutation Ask($input: RequestDataErasureInput!) { requestDataErasure(input: $input) { ${REQUEST} } }`;
const APPROVE = `mutation Approve($id: ID!) { approveDataErasureRequest(id: $id) { ${REQUEST} } }`;
const ONE = `query One($id: ID!) { dataErasureRequest(id: $id) { ${REQUEST} } }`;
const POLICY = '{ dataErasurePolicy { version } }';
const SAVE = `mutation Save($input: SaveDataErasurePolicyInput!) { saveDataErasurePolicy(input: $input) { version } }`;
const NUMBERS = `query Numbers($id: ID!) { listStudentIdentifiers(studentProfileId: $id) { type } }`;
const SET = `mutation Set($input: SetStudentIdentifierInput!) { setStudentIdentifier(input: $input) { type } }`;

interface Request {
  id: string;
  status: string;
  studentState: string | null;
  report: { items: { key: string; erased: number; reason: string | null }[] } | null;
}

describe('Data erasure E2E', () => {
  let admin: string;
  let guardian: string;
  let secondInstitute: string;

  beforeAll(async () => {
    admin = (await loginAsInstituteAdmin()).accessToken;
    guardian = (await loginAsGuardian()).accessToken;
    secondInstitute = (await loginAsInstituteAdminSecondInstitute()).accessToken;
  });

  async function newStudent(): Promise<string> {
    const years = await gql<{ academicYears: { id: string; isActive: boolean }[] }>(
      '{ academicYears { id isActive } }',
      {},
      admin,
    );
    const academicYearId = years.data?.academicYears.find((year) => year.isActive)?.id;
    const standards = await gql<{ standards: { id: string }[] }>(
      'query S($id: ID!) { standards(academicYearId: $id) { id } }',
      { id: academicYearId },
      admin,
    );
    const standardId = standards.data?.standards[0]?.id;
    const sections = await gql<{ sections: { id: string }[] }>(
      'query S($id: ID!) { sections(standardId: $id) { id } }',
      { id: standardId },
      admin,
    );
    const created = await gql<{ createStudent: { id: string } }>(
      'mutation C($input: CreateStudentInput!) { createStudent(input: $input) { id } }',
      {
        input: {
          firstName: { en: 'Erasure' },
          gender: 'FEMALE',
          standardId,
          sectionId: sections.data?.sections[0]?.id,
          academicYearId,
        },
      },
      admin,
    );
    expect(created.errors).toBeUndefined();
    const id = created.data?.createStudent.id;
    assert(id);
    return id;
  }

  it('should erase what the setup says, keep the register, and report it', async () => {
    const stored = await gql<{ dataErasurePolicy: { version: number } | null }>(POLICY, {}, admin);
    const saved = await gql<{ saveDataErasurePolicy: { version: number } }>(
      SAVE,
      {
        input: {
          rows: ERASURE_ROW_KEYS.map((key) => ({ key, ...RECOMMENDED_ERASURE_ROWS[key] })),
          expectedVersion: stored.data?.dataErasurePolicy?.version ?? 0,
        },
      },
      admin,
    );
    expect(saved.errors).toBeUndefined();

    const studentProfileId = await newStudent();
    for (const [type, identityNumber] of [
      ['PASSPORT', `E${Date.now()}`],
      ['APAAR', String(Date.now()).slice(-12).padStart(12, '1')],
    ]) {
      const set = await gql(SET, { input: { studentProfileId, type, identityNumber } }, admin);
      expect(set.errors).toBeUndefined();
    }

    const asked = await gql<{ requestDataErasure: Request }>(
      ASK,
      { input: { studentProfileId } },
      admin,
    );
    const id = asked.data?.requestDataErasure.id;
    assert(id);
    for (const res of [
      await gql(ONE, { id }, secondInstitute),
      await gql(APPROVE, { id }, secondInstitute),
    ]) {
      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.ERASURE_REQUEST_NOT_FOUND);
    }

    const approved = await gql<{ approveDataErasureRequest: Request }>(APPROVE, { id }, admin);
    expect(approved.errors).toBeUndefined();
    const done = await vi.waitFor(
      async () => {
        const res = await gql<{ dataErasureRequest: Request }>(ONE, { id }, admin);
        expect(res.data?.dataErasureRequest.status).toBe('COMPLETED');
        return res.data?.dataErasureRequest;
      },
      { timeout: 60_000, interval: 500 },
    );
    expect(done?.studentState).toBe('ENROLLED');
    const items = done?.report?.items ?? [];
    expect(items.map((item) => item.key)).toEqual([...ERASURE_ROW_KEYS]);
    expect(items.find((item) => item.key === 'OPTIONAL_IDENTITY_NUMBERS')?.erased).toBe(1);
    expect(items.find((item) => item.key === 'ADDRESSES')?.reason).toBe('SETUP');
    const left = await gql<{ listStudentIdentifiers: { type: string }[] }>(
      NUMBERS,
      { id: studentProfileId },
      admin,
    );
    expect(left.data?.listStudentIdentifiers).toEqual([{ type: 'APAAR' }]);
  }, 90_000);

  it("should refuse a guardian another family's student", async () => {
    const studentProfileId = await newStudent();
    const res = await gql(ASK, { input: { studentProfileId } }, guardian);
    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.STUDENT_NOT_FOUND);
    const foreign = await gql(
      ASK,
      { input: { studentProfileId: SEED_IDS.STUDENT_PROFILE_1 } },
      secondInstitute,
    );
    expect(foreign.errors?.[0]?.extensions?.code).toBe(ErrorCode.STUDENT_NOT_FOUND);
  });
});
