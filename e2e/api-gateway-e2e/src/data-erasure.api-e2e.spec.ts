/**
 * An erasure request through the real stack: the admin sets up what is erased, a guardian asks for
 * a child, the admin approves what the preview showed, the worker erases, and the register stays.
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
const APPROVE = `mutation Approve($id: ID!, $version: Int!, $state: ErasureStudentState!) { approveDataErasureRequest(id: $id, expectedPolicyVersion: $version, expectedStudentState: $state) { run request { ${REQUEST} } } }`;
const PREVIEW = `query Preview($id: ID!) { dataErasurePreview(studentProfileId: $id) { studentState policyVersion items { key ticked erased kept reason } } }`;
const WITHDRAW = `mutation Withdraw($id: ID!) { withdrawDataErasureRequest(id: $id) { id status } }`;
const LINK = `mutation Link($input: LinkGuardianInput!) { linkGuardianToStudent(input: $input) { id } }`;
const REVOKE = `mutation Revoke($input: RevokeGuardianAccessInput!) { revokeGuardianAccess(input: $input) { id } }`;
const ONE = `query One($id: ID!) { dataErasureRequest(id: $id) { ${REQUEST} } }`;
const POLICY = '{ dataErasurePolicy { version } }';
const SAVE = `mutation Save($input: SaveDataErasurePolicyInput!) { saveDataErasurePolicy(input: $input) { version } }`;
const NUMBERS = `query Numbers($id: ID!) { listStudentIdentifiers(studentProfileId: $id) { type } }`;
const SET = `mutation Set($input: SetStudentIdentifierInput!) { setStudentIdentifier(input: $input) { type } }`;

interface Request {
  id: string;
  status: string;
  studentState: string | null;
  report: {
    items: { key: string; erased: number | null; kept: number | null; reason: string | null }[];
  } | null;
}

interface PreviewItem {
  key: string;
  ticked: boolean;
  erased: number | null;
  kept: number | null;
  reason: string | null;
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

    const link = { studentProfileId, guardianProfileId: SEED_IDS.GUARDIAN_PROFILE_1 };
    const linked = await gql(LINK, { input: { ...link, relationship: 'FATHER' } }, admin);
    expect(linked.errors).toBeUndefined();
    const asked = await gql<{ requestDataErasure: Request }>(
      ASK,
      { input: { studentProfileId } },
      guardian,
    );
    expect(asked.errors).toBeUndefined();
    const id = asked.data?.requestDataErasure.id;
    assert(id);
    const shown = await gql<{
      dataErasurePreview: {
        studentState: string;
        policyVersion: number;
        items: PreviewItem[];
      };
    }>(PREVIEW, { id: studentProfileId }, admin);
    const preview = shown.data?.dataErasurePreview;
    assert(preview);
    const guardianSees = await gql<{ dataErasurePreview: { items: PreviewItem[] } }>(
      PREVIEW,
      { id: studentProfileId },
      guardian,
    );
    // The same rows; the numbers are for who decides.
    expect(preview.items.filter(({ erased }) => erased === null)).toEqual([]);
    expect(guardianSees.data?.dataErasurePreview.items).toEqual(
      preview.items.map((item) => ({
        ...item,
        erased: null,
        kept: null,
        reason: item.ticked ? null : 'SETUP',
      })),
    );
    const decision = { id, version: preview.policyVersion, state: preview.studentState };
    for (const res of [
      await gql(ONE, { id }, secondInstitute),
      await gql(APPROVE, decision, secondInstitute),
    ]) {
      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.ERASURE_REQUEST_NOT_FOUND);
    }

    const stale = await gql(APPROVE, { ...decision, version: decision.version + 1 }, admin);
    expect(stale.errors?.[0]?.extensions?.code).toBe(ErrorCode.CONCURRENT_MODIFICATION);
    const taken = await gql(WITHDRAW, { id }, admin);
    expect(taken.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);

    const approved = await gql<{ approveDataErasureRequest: { run: string } }>(
      APPROVE,
      decision,
      admin,
    );
    expect(approved.errors).toBeUndefined();
    expect(approved.data?.approveDataErasureRequest.run).toBe('STARTED');
    const done = await vi.waitFor(
      async () => {
        const res = await gql<{ dataErasureRequest: Request }>(ONE, { id }, admin);
        expect(res.data?.dataErasureRequest.status).toBe('COMPLETED');
        return res.data?.dataErasureRequest;
      },
      { timeout: 60_000, interval: 500 },
    );
    expect(done?.studentState).toBe('ENROLLED');
    const read = await gql<{ dataErasureRequest: Request }>(ONE, { id }, guardian);
    expect(read.data?.dataErasureRequest.report?.items).toEqual(
      done?.report?.items.map((item) => ({
        ...item,
        erased: null,
        kept: null,
        reason: item.reason === 'SETUP' ? 'SETUP' : null,
      })),
    );
    const closed = await gql(REVOKE, { input: link }, admin);
    expect(closed.errors).toBeUndefined();
    const items = done?.report?.items ?? [];
    expect(
      items
        .filter((item) => item.reason !== 'SETUP')
        .map(({ key, erased, kept }) => ({ key, erased, kept })),
    ).toEqual(
      preview.items
        .filter((item) => item.ticked)
        .map(({ key, erased, kept }) => ({ key, erased, kept })),
    );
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

  it('should refuse the approval of whoever recorded the request', async () => {
    const studentProfileId = await newStudent();
    const asked = await gql<{ requestDataErasure: Request }>(
      ASK,
      { input: { studentProfileId } },
      admin,
    );
    const id = asked.data?.requestDataErasure.id;
    assert(id);
    const shown = await gql<{
      dataErasurePreview: { studentState: string; policyVersion: number };
    }>(PREVIEW, { id: studentProfileId }, admin);
    const res = await gql(
      APPROVE,
      {
        id,
        version: shown.data?.dataErasurePreview.policyVersion,
        state: shown.data?.dataErasurePreview.studentState,
      },
      admin,
    );
    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.ERASURE_OWN_REQUEST);
    const back = await gql(WITHDRAW, { id }, admin);
    expect(back.errors).toBeUndefined();
  });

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
