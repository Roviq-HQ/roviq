/**
 * ROV-274: department clearance of a Transfer Certificate is a recorded human decision. The
 * institute chooses its departments; a request keeps the ones it started with; each department's
 * role decides only for its own department; the principal may clear in a department's place with
 * a reason; the last clear starts the TC data once. Runs the real guards, abilities and RLS.
 */
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import {
  AcademicStatus,
  AdmissionType,
  DEFAULT_ROLE_ABILITIES,
  type DefaultRole,
  ErrorCode,
  Gender,
  SocialCategory,
  type TcClearanceDepartment,
  TcStatus,
} from '@roviq/common-types';
import {
  academicYears,
  type DrizzleDB,
  instituteConfigs,
  memberships,
  mkAdminCtx,
  mkInstituteCtx,
  roles,
  SYSTEM_USER_ID,
  sections,
  standards,
  studentAcademics,
  studentProfiles,
  tcRegister,
  tenantUserProfiles,
  userProfiles,
  users,
  withAdmin,
  withTenant,
} from '@roviq/database';
import { TemporalClientService } from '@roviq/temporal';
import {
  createInstituteToken,
  createIntegrationApp,
  createMock,
  createResellerToken,
  createTestInstitute,
  createTestTeacher,
  gqlRequest,
  type IntegrationAppResult,
  RESELLER_DIRECT_ID,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';
import { createTCIssuanceActivities } from '../workflows/tc-issuance.activities.ts';
import type { TCDataPopulationInput } from '../workflows/tc-issuance.types.ts';

const ORIGIN = 'test:tc-clearance';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

interface Actor {
  userId: string;
  token: string;
}

interface Place {
  yearId: string;
  standardId: string;
  sectionId: string;
}

interface ClearanceEntry {
  department: TcClearanceDepartment;
  cleared: boolean;
  decided: boolean;
  overridden: boolean;
  by: string | null;
  byFirstName: Record<string, string> | null;
  at: string | null;
  notes: string | null;
}

interface TcFields {
  id: string;
  status: TcStatus;
  clearances: ClearanceEntry[];
}

const ENTRY = 'department cleared decided overridden by byFirstName at notes';
const RECORD = `mutation ($input: RecordTcClearanceInput!) {
  recordTcClearance(input: $input) { id status clearances { ${ENTRY} } }
}`;
const OVERRIDE = `mutation ($input: OverrideTcClearanceInput!) {
  overrideTcClearance(input: $input) { id status clearances { ${ENTRY} } }
}`;
const DESK = `query ($department: TcClearanceDepartment) {
  tcClearanceRequests(department: $department) {
    id studentProfileId studentFirstName admissionNumber standardName sectionName reason requestedAt
    clearances { ${ENTRY} }
  }
}`;
const DETAILS = `query ($id: ID!) {
  getTCDetails(id: $id) { id status tcData clearances { ${ENTRY} } }
}`;
const REQUEST_TC = `mutation ($input: RequestTCInput!) { requestTC(input: $input) { id status } }`;
const UPDATE_CONFIG = `mutation ($input: UpdateInstituteConfigInput!) {
  updateInstituteConfig(input: $input) { id config { tcClearanceDepartments } }
}`;

interface DeskRow {
  id: string;
  studentProfileId: string;
  studentFirstName: Record<string, string>;
  admissionNumber: string;
  standardName: Record<string, string> | null;
  sectionName: Record<string, string> | null;
  reason: string;
  requestedAt: string;
  clearances: ClearanceEntry[];
}

describe('TC department clearance (integration)', () => {
  let result: IntegrationAppResult;
  let instA: TestInstitute;
  let instB: TestInstitute;
  let placeA: Place;
  let placeB: Place;
  let admin: Actor;
  let accountant: Actor;
  let librarian: Actor;
  let principal: Actor;
  let teacher: Actor;
  /** B's request waiting on its LIBRARY clearance. */
  let foreignTcId: string;
  const startWorkflow = vi.fn<TemporalClientService['startWorkflow']>();
  const startWorkflowOnce = vi.fn<TemporalClientService['startWorkflowOnce']>();

  const request = foreignIdRequests({
    httpServer: () => result.httpServer,
    foreignIds: () => [instB, foreignTcId],
    specFile: import.meta.filename,
  });

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx(ORIGIN), fn);

  async function setDepartments(tenantId: string, departments: TcClearanceDepartment[]) {
    await asAdmin((tx) =>
      tx
        .insert(instituteConfigs)
        .values({ tenantId, tcClearanceDepartments: departments, ...BY })
        .onConflictDoUpdate({
          target: instituteConfigs.tenantId,
          targetWhere: sql`${instituteConfigs.deletedAt} IS NULL`,
          set: { tcClearanceDepartments: departments },
        }),
    );
  }

  async function createPlace(tenantId: string): Promise<Place> {
    return asAdmin(async (tx) => {
      const [year] = await tx
        .insert(academicYears)
        .values({
          tenantId,
          label: '2026-27',
          startDate: '2026-04-01',
          endDate: '2027-03-31',
          isActive: false,
          ...BY,
        })
        .returning({ id: academicYears.id });
      const [standard] = await tx
        .insert(standards)
        .values({
          tenantId,
          academicYearId: year.id,
          name: { en: 'Class 7' },
          numericOrder: 7,
          level: 'UPPER_PRIMARY',
          ...BY,
        })
        .returning({ id: standards.id });
      const [section] = await tx
        .insert(sections)
        .values({
          tenantId,
          standardId: standard.id,
          academicYearId: year.id,
          name: { en: 'B' },
          displayLabel: 'Class 7-B',
          capacity: 40,
          ...BY,
        })
        .returning({ id: sections.id });
      return { yearId: year.id, standardId: standard.id, sectionId: section.id };
    });
  }

  async function createStudent(tenantId: string, place: Place): Promise<string> {
    const suffix = randomUUID().slice(0, 8);
    return asAdmin(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email: `tc_clr_${suffix}@test.local`,
          username: `tc_clr_${suffix}`,
          passwordHash: 'not-a-real-hash',
          ...BY,
        })
        .returning({ id: users.id });
      const name = { firstName: { en: `Leaver ${suffix}` }, lastName: { en: 'Sharma' } };
      await tx
        .insert(userProfiles)
        .values({ userId: user.id, ...name, gender: Gender.FEMALE, ...BY });
      await tx
        .insert(tenantUserProfiles)
        .values({ tenantId, userId: user.id, ...name, gender: Gender.FEMALE, ...BY });
      const [role] = await tx
        .insert(roles)
        .values({
          name: { en: `Student ${suffix}` },
          scope: 'institute',
          tenantId,
          abilities: [],
          isDefault: false,
          isSystem: false,
          ...BY,
        })
        .returning({ id: roles.id });
      const [membership] = await tx
        .insert(memberships)
        .values({ userId: user.id, roleId: role.id, tenantId, abilities: [], ...BY })
        .returning({ id: memberships.id });
      const [profile] = await tx
        .insert(studentProfiles)
        .values({
          tenantId,
          userId: user.id,
          membershipId: membership.id,
          admissionNumber: `CLR-${suffix}`,
          admissionDate: '2026-04-01',
          admissionType: AdmissionType.NEW,
          academicStatus: AcademicStatus.ENROLLED,
          socialCategory: SocialCategory.GENERAL,
          ...BY,
        })
        .returning({ id: studentProfiles.id });
      await tx.insert(studentAcademics).values({
        tenantId,
        studentProfileId: profile.id,
        academicYearId: place.yearId,
        standardId: place.standardId,
        sectionId: place.sectionId,
        ...BY,
      });
      return profile.id;
    });
  }

  /** A member of A whose role holds a default role's rules. */
  async function actor(role: DefaultRole): Promise<Actor> {
    const record = await createTestTeacher(result.db, instA.tenantId);
    await asAdmin(async (tx) => {
      await tx
        .update(roles)
        .set({ abilities: DEFAULT_ROLE_ABILITIES[role] })
        .where(eq(roles.id, record.roleId));
      await tx
        .update(memberships)
        .set({ abilities: [] })
        .where(eq(memberships.id, record.membershipId));
      await tx.insert(tenantUserProfiles).values({
        tenantId: instA.tenantId,
        userId: record.userId,
        firstName: { en: `The ${role}` },
        gender: Gender.FEMALE,
        ...BY,
      });
    });
    return {
      userId: record.userId,
      token: createInstituteToken({
        sub: record.userId,
        tenantId: instA.tenantId,
        membershipId: record.membershipId,
        roleId: record.roleId,
      }),
    };
  }

  /** requestTC as A's admin, then the workflow's validation step, as the worker would run it. */
  async function requestedTc(): Promise<{ id: string; studentProfileId: string }> {
    const studentProfileId = await createStudent(instA.tenantId, placeA);
    const response = await gqlRequest<{ requestTC: { id: string } }>(result.httpServer, {
      query: REQUEST_TC,
      token: admin.token,
      variables: {
        input: { studentProfileId, academicYearId: placeA.yearId, reason: 'Family moving to Pune' },
      },
    });
    expect(response.errors).toBeUndefined();
    const id = response.data?.requestTC.id;
    assert(id);
    await createTCIssuanceActivities(result.db).validateRequest(
      instA.tenantId,
      id,
      studentProfileId,
      false,
    );
    return { id, studentProfileId };
  }

  const stored = async (id: string) => {
    const [row] = await asAdmin((tx) =>
      tx
        .select({ status: tcRegister.status, clearances: tcRegister.clearances })
        .from(tcRegister)
        .where(eq(tcRegister.id, id)),
    );
    assert(row);
    return row;
  };

  const record = (
    who: Actor,
    input: { tcId: string; department: string; cleared: boolean; note?: string | null },
  ) =>
    request<{ recordTcClearance: TcFields }>({
      query: RECORD,
      token: who.token,
      variables: { input },
    });

  const override = (who: Actor, input: { tcId: string; department: string; reason: string }) =>
    request<{ overrideTcClearance: TcFields }>({
      query: OVERRIDE,
      token: who.token,
      variables: { input },
    });

  const desk = (who: Actor, department?: TcClearanceDepartment) =>
    request<{ tcClearanceRequests: DeskRow[] }>({
      query: DESK,
      token: who.token,
      variables: department ? { department } : {},
    });

  /** The population run the last clear asked for, run as the worker would. */
  async function runPopulation(tc: { id: string; studentProfileId: string }): Promise<void> {
    const expected: TCDataPopulationInput = {
      tenantId: instA.tenantId,
      tcRegisterId: tc.id,
      studentProfileId: tc.studentProfileId,
    };
    expect(startWorkflowOnce.mock.calls.map(([, options]) => options.args)).toEqual([[expected]]);
    await createTCIssuanceActivities(result.db).populateTcData(
      expected.tenantId,
      expected.tcRegisterId,
      expected.studentProfileId,
    );
  }

  beforeAll(async () => {
    result = await createIntegrationApp({
      modules: [AppModule],
      overrides: [
        {
          provide: TemporalClientService,
          useValue: createMock<TemporalClientService>({ startWorkflow, startWorkflowOnce }),
        },
      ],
    });
    instA = await createTestInstitute(result.db);
    instB = await createTestInstitute(result.db);
    await setDepartments(instA.tenantId, ['ACCOUNTS', 'LIBRARY']);
    await setDepartments(instB.tenantId, ['LIBRARY']);
    placeA = await createPlace(instA.tenantId);
    placeB = await createPlace(instB.tenantId);
    admin = {
      userId: instA.userId,
      token: createInstituteToken({
        sub: instA.userId,
        tenantId: instA.tenantId,
        membershipId: instA.membershipId,
        roleId: instA.roleId,
      }),
    };
    accountant = await actor('accountant');
    librarian = await actor('librarian');
    principal = await actor('principal');
    const plainTeacher = await createTestTeacher(result.db, instA.tenantId);
    teacher = {
      userId: plainTeacher.userId,
      token: createInstituteToken({
        sub: plainTeacher.userId,
        tenantId: instA.tenantId,
        membershipId: plainTeacher.membershipId,
        roleId: plainTeacher.roleId,
      }),
    };

    const foreignStudent = await createStudent(instB.tenantId, placeB);
    const [foreign] = await asAdmin((tx) =>
      tx
        .insert(tcRegister)
        .values({
          tenantId: instB.tenantId,
          studentProfileId: foreignStudent,
          academicYearId: placeB.yearId,
          tcSerialNumber: `TC-REQ-${randomUUID()}`,
          status: TcStatus.CLEARANCE_PENDING,
          reason: 'Moving to another state',
          clearances: { LIBRARY: { cleared: false } },
          requestedBy: SYSTEM_USER_ID,
          ...BY,
        })
        .returning({ id: tcRegister.id }),
    );
    foreignTcId = foreign.id;
  });

  afterAll(async () => {
    await result?.close();
  });

  beforeEach(() => {
    startWorkflow.mockReset();
    startWorkflow.mockResolvedValue('run-id');
    startWorkflowOnce.mockReset();
    startWorkflowOnce.mockResolvedValue(true);
  });

  it('keeps a request in CLEARANCE_PENDING with one undecided entry per department of the institute', async () => {
    const tc = await requestedTc();

    const details = await gqlRequest<{ getTCDetails: TcFields & { tcData: unknown } }>(
      result.httpServer,
      { query: DETAILS, token: admin.token, variables: { id: tc.id } },
    );

    expect(details.errors).toBeUndefined();
    const undecided = (department: TcClearanceDepartment): ClearanceEntry => ({
      department,
      cleared: false,
      decided: false,
      overridden: false,
      by: null,
      byFirstName: null,
      at: null,
      notes: null,
    });
    expect(details.data?.getTCDetails).toEqual({
      id: tc.id,
      status: TcStatus.CLEARANCE_PENDING,
      tcData: {},
      clearances: [undecided('ACCOUNTS'), undecided('LIBRARY')],
    });
    expect(await stored(tc.id)).toEqual({
      status: TcStatus.CLEARANCE_PENDING,
      clearances: { ACCOUNTS: { cleared: false }, LIBRARY: { cleared: false } },
    });
  });

  it('records each department’s decision, a hold and then a clear, and generates the TC after the last one', async () => {
    const tc = await requestedTc();

    const accounts = await record(accountant, {
      tcId: tc.id,
      department: 'ACCOUNTS',
      cleared: true,
      note: null,
    });
    expect(accounts.errors).toBeUndefined();
    const accountsEntry = accounts.data?.recordTcClearance.clearances[0];
    assert(accountsEntry?.at);
    expect(accountsEntry).toEqual({
      department: 'ACCOUNTS',
      cleared: true,
      decided: true,
      overridden: false,
      by: accountant.userId,
      byFirstName: { en: 'The accountant' },
      at: accountsEntry.at,
      notes: null,
    });
    expect(accounts.data?.recordTcClearance.status).toBe(TcStatus.CLEARANCE_PENDING);

    const hold = await record(librarian, {
      tcId: tc.id,
      department: 'LIBRARY',
      cleared: false,
      note: '  Two books not returned  ',
    });
    expect(hold.errors).toBeUndefined();
    expect(hold.data?.recordTcClearance.status).toBe(TcStatus.CLEARANCE_PENDING);
    const held = (await stored(tc.id)).clearances?.LIBRARY;
    assert(held?.at);
    expect(held).toEqual({
      cleared: false,
      by: librarian.userId,
      at: held.at,
      notes: 'Two books not returned',
    });
    expect(startWorkflowOnce).not.toHaveBeenCalled();

    const clear = await record(librarian, { tcId: tc.id, department: 'LIBRARY', cleared: true });
    expect(clear.errors).toBeUndefined();
    expect(clear.data?.recordTcClearance.status).toBe(TcStatus.CLEARANCE_COMPLETE);
    expect(startWorkflowOnce).toHaveBeenCalledTimes(1);
    expect(startWorkflowOnce.mock.calls[0]?.[0]).toBe('TCDataPopulationWorkflow');
    expect(startWorkflowOnce.mock.calls[0]?.[1].workflowId).toBe(`tc-populate:${tc.id}`);
    expect(startWorkflowOnce.mock.calls[0]?.[1].args).toEqual([
      { tenantId: instA.tenantId, tcRegisterId: tc.id, studentProfileId: tc.studentProfileId },
    ]);

    await runPopulation(tc);
    const details = await gqlRequest<{
      getTCDetails: TcFields & { tcData: { feesPaidUpTo: string } };
    }>(result.httpServer, { query: DETAILS, token: admin.token, variables: { id: tc.id } });
    expect(details.data?.getTCDetails.status).toBe(TcStatus.GENERATED);
    expect(details.data?.getTCDetails.tcData.feesPaidUpTo).toBe('Yes');
  });

  it('refuses the librarian for ACCOUNTS and writes nothing; a role without a clearance rule is refused by the guard', async () => {
    const tc = await requestedTc();
    const before = await stored(tc.id);

    const librarianOnAccounts = await record(librarian, {
      tcId: tc.id,
      department: 'ACCOUNTS',
      cleared: true,
    });
    const teacherOnLibrary = await record(teacher, {
      tcId: tc.id,
      department: 'LIBRARY',
      cleared: true,
    });
    const teacherDesk = await desk(teacher);

    expect(librarianOnAccounts.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    expect(teacherOnLibrary.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    expect(teacherDesk.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    expect(await stored(tc.id)).toEqual(before);
  });

  it('refuses a reseller token on the clearance operations', async () => {
    const reseller = createResellerToken({
      sub: randomUUID(),
      resellerId: RESELLER_DIRECT_ID,
      membershipId: randomUUID(),
      roleId: randomUUID(),
    });

    const response = await gqlRequest(result.httpServer, { query: DESK, token: reseller });

    expect(response.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('refuses a hold without a note, a department the request does not ask, and a TC not waiting for clearance', async () => {
    const tc = await requestedTc();
    const before = await stored(tc.id);

    const noNote = await record(librarian, { tcId: tc.id, department: 'LIBRARY', cleared: false });
    const blankNote = await record(librarian, {
      tcId: tc.id,
      department: 'LIBRARY',
      cleared: false,
      note: '   ',
    });
    const notAsked = await override(principal, {
      tcId: tc.id,
      department: 'LAB',
      reason: 'The laboratory holds nothing of this student',
    });

    expect(noNote.errors?.[0]?.extensions?.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(blankNote.errors?.[0]?.extensions?.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(notAsked.errors?.[0]?.extensions?.code).toBe(
      ErrorCode.TC_CLEARANCE_DEPARTMENT_NOT_ON_REQUEST,
    );
    expect(await stored(tc.id)).toEqual(before);

    await asAdmin((tx) =>
      tx.update(tcRegister).set({ status: TcStatus.CANCELLED }).where(eq(tcRegister.id, tc.id)),
    );
    const cancelled = await record(librarian, {
      tcId: tc.id,
      department: 'LIBRARY',
      cleared: true,
    });
    expect(cancelled.errors?.[0]?.extensions?.code).toBe(ErrorCode.TC_NOT_AWAITING_CLEARANCE);
    expect((await stored(tc.id)).clearances).toEqual(before.clearances);
  });

  it('refuses a plain decision from the principal and the admin, whose rules name no department', async () => {
    const tc = await requestedTc();
    const before = await stored(tc.id);

    const byPrincipal = await record(principal, {
      tcId: tc.id,
      department: 'ACCOUNTS',
      cleared: true,
    });
    const byAdmin = await record(admin, { tcId: tc.id, department: 'LIBRARY', cleared: true });

    expect(byPrincipal.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    expect(byAdmin.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    expect(await stored(tc.id)).toEqual(before);
  });

  it('lets the principal clear a held ACCOUNTS entry in its place with a reason, and the request completes', async () => {
    const tc = await requestedTc();
    await record(librarian, { tcId: tc.id, department: 'LIBRARY', cleared: true });
    await record(accountant, {
      tcId: tc.id,
      department: 'ACCOUNTS',
      cleared: false,
      note: 'Fees of two months due',
    });

    const shortReason = await override(principal, {
      tcId: tc.id,
      department: 'ACCOUNTS',
      reason: 'Waived',
    });
    const byAccountant = await override(accountant, {
      tcId: tc.id,
      department: 'ACCOUNTS',
      reason: 'The accountant cannot override',
    });
    expect(shortReason.errors?.[0]?.extensions?.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(byAccountant.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    expect((await stored(tc.id)).status).toBe(TcStatus.CLEARANCE_PENDING);

    const overridden = await override(principal, {
      tcId: tc.id,
      department: 'ACCOUNTS',
      reason: 'Family hardship; the managing committee waived the dues',
    });

    expect(overridden.errors).toBeUndefined();
    expect(overridden.data?.overrideTcClearance.status).toBe(TcStatus.CLEARANCE_COMPLETE);
    const entry = (await stored(tc.id)).clearances?.ACCOUNTS;
    assert(entry?.at);
    expect(entry).toEqual({
      cleared: true,
      overridden: true,
      by: principal.userId,
      at: entry.at,
      notes: 'Family hardship; the managing committee waived the dues',
    });
    expect(startWorkflowOnce).toHaveBeenCalledTimes(1);

    await runPopulation(tc);
    const details = await gqlRequest<{
      getTCDetails: { status: string; tcData: { feesPaidUpTo: string } };
    }>(result.httpServer, { query: DETAILS, token: admin.token, variables: { id: tc.id } });
    expect(details.data?.getTCDetails.status).toBe(TcStatus.GENERATED);
    // The override does not say the fees were paid.
    expect(details.data?.getTCDetails.tcData.feesPaidUpTo).toBe('As per institute records');
  });

  it('refuses a department decision on an entry the principal cleared, and keeps the override', async () => {
    const tc = await requestedTc();
    const reason = 'Family hardship; the managing committee waived the dues';
    const overridden = await override(principal, { tcId: tc.id, department: 'ACCOUNTS', reason });
    expect(overridden.errors).toBeUndefined();
    expect(overridden.data?.overrideTcClearance.status).toBe(TcStatus.CLEARANCE_PENDING);
    const before = await stored(tc.id);

    const hold = await record(accountant, {
      tcId: tc.id,
      department: 'ACCOUNTS',
      cleared: false,
      note: 'November fees still due',
    });
    const clear = await record(accountant, { tcId: tc.id, department: 'ACCOUNTS', cleared: true });

    expect(hold.errors?.[0]?.extensions?.code).toBe(ErrorCode.TC_CLEARANCE_ALREADY_CLEARED);
    expect(clear.errors?.[0]?.extensions?.code).toBe(ErrorCode.TC_CLEARANCE_ALREADY_CLEARED);
    expect(await stored(tc.id)).toEqual(before);
    const entry = before.clearances?.ACCOUNTS;
    assert(entry?.at);
    expect(entry).toEqual({
      cleared: true,
      overridden: true,
      by: principal.userId,
      at: entry.at,
      notes: reason,
    });
    expect(startWorkflowOnce).not.toHaveBeenCalled();
  });

  it('answers the accountant’s decision without the TC data, which it cannot select', async () => {
    const tc = await requestedTc();
    const before = await stored(tc.id);

    // GraphQL refuses the document before running it (HTTP 400), naming the missing field.
    await expect(
      request<{ recordTcClearance: TcFields }>({
        query: `mutation ($input: RecordTcClearanceInput!) {
          recordTcClearance(input: $input) { id status tcData }
        }`,
        token: accountant.token,
        variables: { input: { tcId: tc.id, department: 'ACCOUNTS', cleared: true } },
      }),
    ).rejects.toThrow(
      'HTTP 400 from /api/graphql (body: {"errors":[{"message":"Cannot query field \\"tcData\\" on type \\"TcClearanceDecisionModel\\".',
    );
    const fields = await gqlRequest<{ __type: { fields: Array<{ name: string }> } }>(
      result.httpServer,
      {
        query: '{ __type(name: "TcClearanceDecisionModel") { fields { name } } }',
        token: accountant.token,
      },
    );

    // The refused query did not run: nothing was decided.
    expect(await stored(tc.id)).toEqual(before);
    expect(fields.data?.__type.fields.map((field) => field.name).sort()).toEqual([
      'clearances',
      'id',
      'status',
    ]);
  });

  it('answers a TC of another institute as not found and leaves it unchanged', async () => {
    const before = await stored(foreignTcId);

    const recorded = await record(librarian, {
      tcId: foreignTcId,
      department: 'LIBRARY',
      cleared: true,
    });
    const overridden = await override(principal, {
      tcId: foreignTcId,
      department: 'LIBRARY',
      reason: 'Clearing another institute’s request',
    });
    const listed = await desk(librarian);

    expect(recorded.errors?.[0]?.extensions?.code).toBe(ErrorCode.TC_NOT_FOUND);
    expect(overridden.errors?.[0]?.extensions?.code).toBe(ErrorCode.TC_NOT_FOUND);
    expect(listed.errors).toBeUndefined();
    expect(listed.data?.tcClearanceRequests.map((row) => row.id)).not.toContain(foreignTcId);
    expect(await stored(foreignTcId)).toEqual(before);
    expect(startWorkflowOnce).not.toHaveBeenCalled();
  });

  it('lists on the librarian’s desk only requests with a LIBRARY entry, without TC data', async () => {
    const withLibrary = await requestedTc();
    await setDepartments(instA.tenantId, ['ACCOUNTS']);
    const accountsOnly = await requestedTc();
    await setDepartments(instA.tenantId, ['ACCOUNTS', 'LIBRARY']);

    const librarianDesk = await desk(librarian);
    const accountantDesk = await desk(accountant);
    const principalLabDesk = await desk(principal, 'LAB');
    const fields = await gqlRequest<{ __type: { fields: Array<{ name: string }> } }>(
      result.httpServer,
      {
        query: '{ __type(name: "TcClearanceRequestModel") { fields { name } } }',
        token: librarian.token,
      },
    );

    expect(librarianDesk.errors).toBeUndefined();
    const librarianIds = librarianDesk.data?.tcClearanceRequests.map((row) => row.id) ?? [];
    expect(librarianIds).toContain(withLibrary.id);
    expect(librarianIds).not.toContain(accountsOnly.id);
    for (const row of librarianDesk.data?.tcClearanceRequests ?? []) {
      expect(row.clearances.map((entry) => entry.department)).toContain('LIBRARY');
    }
    const row = librarianDesk.data?.tcClearanceRequests.find((r) => r.id === withLibrary.id);
    assert(row);
    expect(row.standardName).toEqual({ en: 'Class 7' });
    expect(row.sectionName).toEqual({ en: 'B' });
    expect(row.reason).toBe('Family moving to Pune');
    expect(row.studentProfileId).toBe(withLibrary.studentProfileId);
    const accountantIds = accountantDesk.data?.tcClearanceRequests.map((r) => r.id) ?? [];
    expect(accountantIds).toContain(withLibrary.id);
    expect(accountantIds).toContain(accountsOnly.id);
    expect(principalLabDesk.data?.tcClearanceRequests).toEqual([]);
    expect(fields.data?.__type.fields.map((field) => field.name)).not.toContain('tcData');
  });

  it('keeps an open request’s departments when the institute changes its list', async () => {
    const tc = await requestedTc();

    const changed = await gqlRequest<{
      updateInstituteConfig: { config: { tcClearanceDepartments: string[] } };
    }>(result.httpServer, {
      query: UPDATE_CONFIG,
      token: admin.token,
      variables: { input: { tcClearanceDepartments: ['HOSTEL', 'LAB'] } },
    });
    const duplicate = await gqlRequest(result.httpServer, {
      query: UPDATE_CONFIG,
      token: admin.token,
      variables: { input: { tcClearanceDepartments: ['LAB', 'LAB'] } },
    });

    expect(changed.errors).toBeUndefined();
    expect(changed.data?.updateInstituteConfig.config.tcClearanceDepartments).toEqual([
      'HOSTEL',
      'LAB',
    ]);
    expect(duplicate.errors?.[0]?.extensions?.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(Object.keys((await stored(tc.id)).clearances ?? {}).sort()).toEqual([
      'ACCOUNTS',
      'LIBRARY',
    ]);
    await setDepartments(instA.tenantId, ['ACCOUNTS', 'LIBRARY']);
  });

  it('takes a request straight to generation when the institute asks no department', async () => {
    await setDepartments(instA.tenantId, []);
    const studentProfileId = await createStudent(instA.tenantId, placeA);
    const [tc] = await asAdmin((tx) =>
      tx
        .insert(tcRegister)
        .values({
          tenantId: instA.tenantId,
          studentProfileId,
          academicYearId: placeA.yearId,
          tcSerialNumber: `TC-REQ-${randomUUID()}`,
          status: TcStatus.REQUESTED,
          reason: 'No clearance asked',
          requestedBy: SYSTEM_USER_ID,
          ...BY,
        })
        .returning({ id: tcRegister.id }),
    );
    const activities = createTCIssuanceActivities(result.db);

    const outcome = await activities.validateRequest(
      instA.tenantId,
      tc.id,
      studentProfileId,
      false,
    );
    const populated = await activities.populateTcData(instA.tenantId, tc.id, studentProfileId);
    await setDepartments(instA.tenantId, ['ACCOUNTS', 'LIBRARY']);

    expect(outcome).toBe(TcStatus.CLEARANCE_COMPLETE);
    assert(populated);
    expect(populated.tcData.feesPaidUpTo).toBe('As per institute records');
    expect(await stored(tc.id)).toEqual({ status: TcStatus.GENERATED, clearances: {} });
  });

  it('refuses an unknown department written straight to the table by the institute role', async () => {
    await expect(
      withTenant(result.db, mkInstituteCtx(instA.tenantId, ORIGIN), (tx) =>
        tx
          .update(instituteConfigs)
          .set({ tcClearanceDepartments: sql`'["CANTEEN"]'::jsonb` })
          .where(eq(instituteConfigs.tenantId, instA.tenantId)),
      ),
    ).rejects.toMatchObject({
      cause: { constraint: 'chk_institute_configs_tc_clearance_departments' },
    });
  });
});
