/**
 * ROV-271: a family asks to erase a student's data, the institute decides by its own setup, and
 * what is erased is fixed at approval.
 */
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditEmitter } from '@roviq/audit';
import {
  DEFAULT_ROLE_ABILITIES,
  ERASURE_ROW_KEYS,
  type ErasureRows,
  ErrorCode,
  erasureItemsFor,
  RECOMMENDED_ERASURE_ROWS,
} from '@roviq/common-types';
import {
  dataErasureRequests,
  instituteConfigs,
  memberships,
  studentGuardianLinks,
  studentProfiles,
  tenantUserProfiles,
  userAddresses,
  userDocuments,
  userIdentifiers,
} from '@roviq/database';
import { TemporalClientService } from '@roviq/temporal';
import {
  createIntegrationApp,
  createTestInstitute,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { WorkflowExecutionAlreadyStartedError } from '@temporalio/client';
import { and, eq } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';
import { BY, erasureFixtures, type Family, type Member } from './erasure-fixtures.ts';

const PERSON = '{ firstName lastName admissionNumber }';
const REQUEST = `id studentProfileId channel status note overdue requestedByCaller canWithdraw rejectionReason studentState policyVersion eraseItems failureCode student ${PERSON} requestedBy ${PERSON} guardian ${PERSON} decidedBy ${PERSON} isOwnRequest requesterStillLinked report { filesRemoved filesKept items { key erased kept reason } }`;
const CREATE = /* GraphQL */ `mutation Create($input: RequestDataErasureInput!) { requestDataErasure(input: $input) { ${REQUEST} } }`;
const ONE = /* GraphQL */ `query One($id: ID!) { dataErasureRequest(id: $id) { ${REQUEST} } }`;
const LIST = /* GraphQL */ `query List($filter: DataErasureFilterInput, $first: Int, $after: String) { dataErasureRequests(filter: $filter, first: $first, after: $after) { totalCount pageInfo { hasNextPage endCursor } edges { node { ${REQUEST} } } } }`;
const PREVIEW = /* GraphQL */ `query Preview($id: ID!) { dataErasurePreview(studentProfileId: $id) { studentState policySet policyVersion items { key ticked erased kept reason } } }`;
const WITHDRAW = /* GraphQL */ `mutation Withdraw($id: ID!) { withdrawDataErasureRequest(id: $id) { ${REQUEST} } }`;
const APPROVE = /* GraphQL */ `mutation Approve($id: ID!, $version: Int!, $state: ErasureStudentState!) { approveDataErasureRequest(id: $id, expectedPolicyVersion: $version, expectedStudentState: $state) { run request { ${REQUEST} } } }`;
const RETRY = /* GraphQL */ `mutation Retry($id: ID!) { retryDataErasureRequest(id: $id) { run request { ${REQUEST} } } }`;
const REJECT = /* GraphQL */ `mutation Reject($id: ID!, $reason: String!) { rejectDataErasureRequest(id: $id, input: { erasureRejectionText: $reason }) { ${REQUEST} } }`;
const POLICY = /* GraphQL */ `{ dataErasurePolicy { version savedAt savedBy ${PERSON} rows { key enrolled left } } }`;
const SAVE = /* GraphQL */ `mutation Save($input: SaveDataErasurePolicyInput!) { saveDataErasurePolicy(input: $input) { version savedBy ${PERSON} rows { key enrolled left } } }`;
const AVAILABLE = /* GraphQL */ `{ dataErasureAvailability { executionEnabled policySet } }`;
const REASON = 'The register must be kept for now.';

interface Request {
  id: string;
  studentProfileId: string;
  channel: string;
  status: string;
  note: string | null;
  canWithdraw: boolean;
  requestedByCaller: boolean;
  rejectionReason: string | null;
  studentState: string | null;
  policyVersion: number | null;
  eraseItems: string[] | null;
  isOwnRequest: boolean;
  requesterStillLinked: boolean | null;
  student: unknown;
  requestedBy: unknown;
  guardian: unknown;
  decidedBy: unknown;
}
interface Run {
  run: string;
  request: Request;
}
interface Page {
  dataErasureRequests: {
    totalCount: number;
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    edges: { node: Request }[];
  };
}

const rowsInput = (rows: ErasureRows = RECOMMENDED_ERASURE_ROWS) =>
  ERASURE_ROW_KEYS.map((key) => ({ key, ...rows[key] }));
const NONE = Object.fromEntries(
  ERASURE_ROW_KEYS.map((key) => [key, { enrolled: false, left: false }]),
) as ErasureRows;

describe('erasure requests (ROV-271)', () => {
  let result: IntegrationAppResult;
  let a: TestInstitute;
  let b: TestInstitute;
  let adminToken: string;
  let principal: Member;
  let clerk: Member;
  let familyB: Family;
  let foreignRequest: string;
  let start: MockInstance<TemporalClientService['startWorkflow']>;
  const fx = erasureFixtures(() => result.db);

  const request = foreignIdRequests({
    httpServer: () => result.httpServer,
    foreignIds: () => [foreignRequest, familyB.child.id, familyB.guardianProfileId],
    callerTokens: () => [adminToken, principal.token],
    specFile: import.meta.filename,
  });
  const send = <T>(token: string, query: string, variables?: Record<string, unknown>) =>
    request<T>({ query, variables, token });
  const codeOf = (res: { errors?: { extensions?: { code?: unknown } }[] }) =>
    res.errors?.[0]?.extensions?.code;
  const ask = (token: string, studentProfileId: string, input: Record<string, unknown> = {}) =>
    send<{ requestDataErasure: Request }>(token, CREATE, { input: { studentProfileId, ...input } });
  async function asked(token: string, studentProfileId: string, input = {}) {
    const res = await ask(token, studentProfileId, input);
    expect(res.errors).toBeUndefined();
    if (!res.data) throw new Error('requestDataErasure returned no data');
    return res.data.requestDataErasure;
  }
  /** Approves what a preview of an enrolled student under the first setup showed. */
  const approve = (token: string, id: string, shown: { version?: number; state?: string } = {}) =>
    send<{ approveDataErasureRequest: Run }>(token, APPROVE, {
      id,
      version: 1,
      state: 'ENROLLED',
      ...shown,
    });
  const countOf = async (tenantId: string) =>
    (
      await fx.asAdmin((tx) =>
        tx
          .select({ id: dataErasureRequests.id })
          .from(dataErasureRequests)
          .where(eq(dataErasureRequests.tenantId, tenantId)),
      )
    ).length;

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    a = await createTestInstitute(result.db);
    b = await createTestInstitute(result.db);
    adminToken = fx.tokenOf(a);
    principal = await fx.member(a, 'principal');
    clerk = await fx.member(a, 'admin_clerk');
    familyB = await fx.family(b);
    await fx.setPolicy(a);
    await fx.setPolicy(b);
    foreignRequest = (await asked(familyB.token, familyB.child.id)).id;
  });
  afterAll(async () => {
    await result?.close();
  });
  beforeEach(() => {
    start = vi.spyOn(TemporalClientService.prototype, 'startWorkflow').mockResolvedValue('run');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('asking', () => {
    it('should record a guardian’s request for a linked child, due in 90 days', async () => {
      const home = await fx.family(a);
      const mine = await asked(home.token, home.child.id, {
        erasureRequestNote: '  Please\r\nerase  ',
      });
      expect(mine).toMatchObject({
        channel: 'PORTAL',
        status: 'PENDING',
        note: 'Please\nerase',
        requestedByCaller: true,
        canWithdraw: true,
        studentState: null,
        eraseItems: null,
        // Names are for the staff.
        requestedBy: null,
        guardian: null,
      });
      const [row] = await fx.asAdmin((tx) =>
        tx
          .select({ dueAt: dataErasureRequests.dueAt, createdAt: dataErasureRequests.createdAt })
          .from(dataErasureRequests)
          .where(eq(dataErasureRequests.id, mine.id)),
      );
      expect(Math.round((row.dueAt.getTime() - row.createdAt.getTime()) / 86_400_000)).toBe(90);
      expect(start).not.toHaveBeenCalled();
    });

    it('should record a written request of staff, with the guardian it came from', async () => {
      const home = await fx.family(a);
      const written = await asked(clerk.token, home.child.id, {
        guardianProfileId: home.guardianProfileId,
      });
      expect(written).toMatchObject({
        channel: 'WRITTEN',
        canWithdraw: false,
        guardian: { firstName: { en: 'parent' } },
        requestedBy: { firstName: { en: 'admin_clerk' } },
      });
      // The guardian sees the request, not who recorded it.
      const seen = await send<{ dataErasureRequest: Request }>(home.token, ONE, { id: written.id });
      expect(seen.data?.dataErasureRequest).toMatchObject({
        status: 'PENDING',
        requestedByCaller: false,
        canWithdraw: false,
        requestedBy: null,
        guardian: null,
      });
    });

    it('should refuse another family’s child, a revoked link and an unknown student alike', async () => {
      const home = await fx.family(a);
      const other = await fx.family(a);
      const before = await countOf(a.tenantId);
      const answers = [await ask(home.token, other.child.id), await ask(home.token, randomUUID())];
      await fx.asAdmin((tx) =>
        tx
          .update(studentGuardianLinks)
          .set({ accessRevokedAt: new Date(), accessRevokedBy: a.userId })
          .where(eq(studentGuardianLinks.studentProfileId, home.child.id)),
      );
      answers.push(await ask(home.token, home.child.id));
      for (const answer of answers) {
        expect(codeOf(answer)).toBe(ErrorCode.STUDENT_NOT_FOUND);
        expect(answer.errors?.[0]?.message).toBe(answers[0]?.errors?.[0]?.message);
      }
      expect(await countOf(a.tenantId)).toBe(before);
    });

    it('should refuse a guardian who names a guardian, and a guardian who is not linked', async () => {
      const home = await fx.family(a);
      const other = await fx.family(a);
      const before = await countOf(a.tenantId);
      expect(
        codeOf(await ask(home.token, home.child.id, { guardianProfileId: home.guardianProfileId })),
      ).toBe(ErrorCode.FORBIDDEN);
      expect(
        codeOf(
          await ask(clerk.token, home.child.id, { guardianProfileId: other.guardianProfileId }),
        ),
      ).toBe(ErrorCode.GUARDIAN_NOT_FOUND);
      // One whose access was closed is no source of a written request.
      await fx.asAdmin((tx) =>
        tx
          .update(studentGuardianLinks)
          .set({ accessRevokedAt: new Date(), accessRevokedBy: a.userId })
          .where(eq(studentGuardianLinks.guardianProfileId, home.guardianProfileId)),
      );
      expect(
        codeOf(
          await ask(clerk.token, home.child.id, { guardianProfileId: home.guardianProfileId }),
        ),
      ).toBe(ErrorCode.GUARDIAN_NOT_FOUND);
      expect(await countOf(a.tenantId)).toBe(before);
    });

    it('should keep one open request per student, also against two at once', async () => {
      const home = await fx.family(a);
      const answers = await Promise.all([
        ask(home.token, home.child.id),
        ask(clerk.token, home.child.id),
        ask(adminToken, home.child.id),
      ]);
      expect(answers.filter((answer) => !answer.errors)).toHaveLength(1);
      for (const answer of answers.filter((one) => one.errors)) {
        expect(codeOf(answer)).toBe(ErrorCode.ERASURE_REQUEST_ALREADY_OPEN);
      }
    });

    it('should allow a new request after the first was taken back', async () => {
      const home = await fx.family(a);
      const first = await asked(home.token, home.child.id);
      await send(home.token, WITHDRAW, { id: first.id });
      await asked(home.token, home.child.id);
    });

    it.each([
      ['too long', 'x'.repeat(1001)],
      ['with a control character', 'Please\u0001erase'],
    ])('should refuse a note %s', async (_label, erasureRequestNote) => {
      const home = await fx.family(a);
      expect(codeOf(await ask(home.token, home.child.id, { erasureRequestNote }))).toBe(
        ErrorCode.ERASURE_TEXT_INVALID,
      );
    });

    it.each(['class_teacher', 'nurse', 'receptionist', 'vice_principal', 'student'] as const)(
      'should refuse a %s every operation',
      async (role) => {
        const home = await fx.family(a);
        const { id } = await asked(home.token, home.child.id);
        const member = await fx.member(a, role);
        const answers = [
          await ask(member.token, home.child.id),
          await send(member.token, ONE, { id }),
          await send(member.token, LIST),
          await send(member.token, PREVIEW, { id: home.child.id }),
          await send(member.token, POLICY),
          await send(member.token, WITHDRAW, { id }),
          await approve(member.token, id),
          await send(member.token, RETRY, { id }),
          await send(member.token, REJECT, { id, reason: REASON }),
          await send(member.token, SAVE, { input: { rows: rowsInput(), expectedVersion: 1 } }),
        ];
        expect(answers.map(codeOf)).toEqual(answers.map(() => ErrorCode.FORBIDDEN));
        expect((await fx.requestRow(id)).status).toBe('PENDING');
      },
    );

    it('should refuse a clerk and a guardian the decisions', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      for (const token of [clerk.token, home.token]) {
        for (const [query, variables] of [
          [APPROVE, { id, version: 1, state: 'ENROLLED' }],
          [RETRY, { id }],
          [REJECT, { id, reason: REASON }],
          [SAVE, { input: { rows: rowsInput(), expectedVersion: 1 } }],
        ] as const) {
          expect(codeOf(await send(token, query, variables))).toBe(ErrorCode.FORBIDDEN);
        }
      }
      expect(codeOf(await send(clerk.token, WITHDRAW, { id }))).toBe(ErrorCode.FORBIDDEN);
    });
  });

  describe('reading', () => {
    it('should list to a guardian the requests of linked children only, without another’s note', async () => {
      const home = await fx.family(a);
      const other = await fx.guardian(a, [home.child.id]);
      const stranger = await fx.family(a);
      await asked(stranger.token, stranger.child.id);
      const { id } = await asked(other.token, home.child.id, { erasureRequestNote: 'Private' });
      const page = await send<Page>(home.token, LIST);
      expect(page.data?.dataErasureRequests.totalCount).toBe(1);
      expect(page.data?.dataErasureRequests.edges.map(({ node }) => node)).toEqual([
        expect.objectContaining({ id, note: null, requestedByCaller: false, canWithdraw: false }),
      ]);
      const theirs = await send<Page>(other.token, LIST);
      expect(theirs.data?.dataErasureRequests.edges[0]?.node.note).toBe('Private');
      const staff = await send<{ dataErasureRequest: Request }>(principal.token, ONE, { id });
      expect(staff.data?.dataErasureRequest).toMatchObject({
        note: 'Private',
        canWithdraw: false,
        isOwnRequest: false,
        requesterStillLinked: true,
      });
    });

    it('should tell the staff when the guardian who asked has no access any more', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      const linked = async (token: string) =>
        (await send<{ dataErasureRequest: Request }>(token, ONE, { id })).data?.dataErasureRequest
          .requesterStillLinked;
      expect(await linked(principal.token)).toBe(true);
      expect(await linked(home.token)).toBeNull();
      const link = eq(studentGuardianLinks.studentProfileId, home.child.id);
      await fx.asAdmin((tx) =>
        tx
          .update(studentGuardianLinks)
          .set({ accessRevokedAt: new Date(), accessRevokedBy: a.userId })
          .where(link),
      );
      expect(await linked(principal.token)).toBe(false);
      await fx.asAdmin((tx) =>
        tx
          .update(studentGuardianLinks)
          .set({
            accessRevokedAt: null,
            accessRevokedBy: null,
            deletedAt: new Date(),
            deletedBy: a.userId,
          })
          .where(link),
      );
      expect(await linked(principal.token)).toBe(false);
      // It is a warning: the institute may still act on the request.
      expect((await approve(principal.token, id)).errors).toBeUndefined();
    });

    it('should show the staff a deleted student’s name, number and preview, and approve', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      await fx.asAdmin((tx) =>
        tx
          .update(studentProfiles)
          .set({ deletedAt: new Date(), deletedBy: a.userId })
          .where(eq(studentProfiles.id, home.child.id)),
      );
      const seen = await send<{ dataErasureRequest: Request }>(principal.token, ONE, { id });
      expect(seen.data?.dataErasureRequest.student).toMatchObject({
        firstName: { en: 'Child' },
        admissionNumber: expect.stringMatching(/^ERA-/),
      });
      const shown = await send<{ dataErasurePreview: { policyVersion: number } }>(
        principal.token,
        PREVIEW,
        { id: home.child.id },
      );
      expect(shown.data?.dataErasurePreview.policyVersion).toBe(1);
      const roleId = await fx.role(a, [
        {
          action: 'read',
          subject: 'DataErasureRequest',
          conditions: { studentProfileId: { $in: [home.child.id] } },
        },
      ]);
      const limited = await fx.join(a, await fx.person('Limited'), roleId);
      for (const token of [home.token, limited.token]) {
        expect(codeOf(await send(token, PREVIEW, { id: home.child.id }))).toBe(
          ErrorCode.STUDENT_NOT_FOUND,
        );
      }
      expect((await approve(principal.token, id)).errors).toBeUndefined();
    });

    it('should page, and filter by student and status', async () => {
      const inst = await createTestInstitute(result.db);
      const token = fx.tokenOf(inst);
      const homes = [await fx.family(inst), await fx.family(inst), await fx.family(inst)];
      const ids: string[] = [];
      for (const home of homes) ids.push((await asked(home.token, home.child.id)).id);
      await send(homes[0].token, WITHDRAW, { id: ids[0] });
      const first = await send<Page>(token, LIST, { first: 2 });
      expect(first.data?.dataErasureRequests.edges.map(({ node }) => node.id)).toEqual([
        ids[2],
        ids[1],
      ]);
      const rest = await send<Page>(token, LIST, {
        first: 2,
        after: first.data?.dataErasureRequests.pageInfo.endCursor,
      });
      expect(rest.data?.dataErasureRequests.edges.map(({ node }) => node.id)).toEqual([ids[0]]);
      const withdrawn = await send<Page>(token, LIST, { filter: { status: 'WITHDRAWN' } });
      expect(withdrawn.data?.dataErasureRequests.totalCount).toBe(1);
      const one = await send<Page>(token, LIST, {
        filter: { studentProfileId: homes[1].child.id },
      });
      expect(one.data?.dataErasureRequests.edges.map(({ node }) => node.id)).toEqual([ids[1]]);
    });

    it('should answer another institute’s ids like ids of no row (dataErasureRequest, dataErasureRequests, dataErasurePreview, requestDataErasure, withdrawDataErasureRequest, approveDataErasureRequest, rejectDataErasureRequest, retryDataErasureRequest)', async () => {
      const before = await fx.requestRow(foreignRequest);
      const own = await fx.family(a);
      for (const token of [adminToken, principal.token]) {
        for (const [query, variables, code] of [
          [ONE, { id: foreignRequest }, ErrorCode.ERASURE_REQUEST_NOT_FOUND],
          [PREVIEW, { id: familyB.child.id }, ErrorCode.STUDENT_NOT_FOUND],
          [CREATE, { input: { studentProfileId: familyB.child.id } }, ErrorCode.STUDENT_NOT_FOUND],
          [
            CREATE,
            {
              input: {
                studentProfileId: own.child.id,
                guardianProfileId: familyB.guardianProfileId,
              },
            },
            ErrorCode.GUARDIAN_NOT_FOUND,
          ],
          [WITHDRAW, { id: foreignRequest }, ErrorCode.ERASURE_REQUEST_NOT_FOUND],
          [
            APPROVE,
            { id: foreignRequest, version: 1, state: 'ENROLLED' },
            ErrorCode.ERASURE_REQUEST_NOT_FOUND,
          ],
          [REJECT, { id: foreignRequest, reason: REASON }, ErrorCode.ERASURE_REQUEST_NOT_FOUND],
          [RETRY, { id: foreignRequest }, ErrorCode.ERASURE_REQUEST_NOT_FOUND],
        ] as const) {
          expect(codeOf(await send(token, query, variables))).toBe(code);
        }
        const list = await send<Page>(token, LIST, {
          filter: { studentProfileId: familyB.child.id },
        });
        expect(list.data?.dataErasureRequests.totalCount).toBe(0);
      }
      expect(await fx.requestRow(foreignRequest)).toEqual(before);
      expect(start).not.toHaveBeenCalled();
    });
  });

  describe('taking back and rejecting', () => {
    it('should let the guardian who asked take it back, and nobody else of the family', async () => {
      const home = await fx.family(a);
      const other = await fx.guardian(a, [home.child.id]);
      const { id } = await asked(home.token, home.child.id);
      expect(codeOf(await send(other.token, WITHDRAW, { id }))).toBe(
        ErrorCode.ERASURE_REQUEST_NOT_FOUND,
      );
      const done = await send<{ withdrawDataErasureRequest: Request }>(home.token, WITHDRAW, {
        id,
      });
      expect(done.data?.withdrawDataErasureRequest).toMatchObject({
        status: 'WITHDRAWN',
        canWithdraw: false,
      });
      expect(codeOf(await send(home.token, WITHDRAW, { id }))).toBe(
        ErrorCode.INVALID_STATE_TRANSITION,
      );
    });

    it('should refuse the staff a guardian’s request, and let the recorder take back a written one', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      for (const token of [principal.token, adminToken]) {
        const seen = await send<{ dataErasureRequest: Request }>(token, ONE, { id });
        expect(seen.data?.dataErasureRequest.canWithdraw).toBe(false);
        expect(codeOf(await send(token, WITHDRAW, { id }))).toBe(ErrorCode.FORBIDDEN);
      }
      expect((await fx.requestRow(id)).status).toBe('PENDING');
      const other = await fx.family(a);
      const written = await asked(principal.token, other.child.id);
      expect(written.canWithdraw).toBe(true);
      expect(codeOf(await send(adminToken, WITHDRAW, { id: written.id }))).toBe(
        ErrorCode.FORBIDDEN,
      );
      expect((await send(principal.token, WITHDRAW, { id: written.id })).errors).toBeUndefined();
    });

    it('should reject with a reason the family reads, once', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      for (const reason of ['Too short', 'x'.repeat(501), `${REASON}\u0001`]) {
        expect(codeOf(await send(principal.token, REJECT, { id, reason }))).toBe(
          ErrorCode.ERASURE_TEXT_INVALID,
        );
      }
      expect((await fx.requestRow(id)).status).toBe('PENDING');
      const done = await send(principal.token, REJECT, { id, reason: `  ${REASON} ` });
      expect(done.errors).toBeUndefined();
      const seen = await send<{ dataErasureRequest: Request }>(home.token, ONE, { id });
      expect(seen.data?.dataErasureRequest).toMatchObject({
        status: 'REJECTED',
        rejectionReason: REASON,
        decidedBy: null,
      });
      for (const [query, variables] of [
        [REJECT, { id, reason: REASON }],
        [APPROVE, { id, version: 1, state: 'ENROLLED' }],
        [WITHDRAW, { id }],
        [RETRY, { id }],
      ] as const) {
        expect(codeOf(await send(principal.token, query, variables))).toBe(
          ErrorCode.INVALID_STATE_TRANSITION,
        );
      }
    });
  });

  describe('approving', () => {
    it.each([
      ['ENROLLED', 'ENROLLED'],
      ['SUSPENDED', 'ENROLLED'],
      ['WITHDRAWN', 'LEFT'],
      ['GRADUATED', 'LEFT'],
    ] as const)(
      'should fix what is erased for a student who is %s and start the run',
      async (status, state) => {
        const home = await fx.family(a, status);
        const { id } = await asked(home.token, home.child.id);
        const done = await approve(principal.token, id, { state });
        const items = erasureItemsFor(RECOMMENDED_ERASURE_ROWS, state);
        expect(done.data?.approveDataErasureRequest.run).toBe('STARTED');
        expect(done.data?.approveDataErasureRequest.request).toMatchObject({
          status: 'APPROVED',
          studentState: state,
          policyVersion: 1,
          eraseItems: items,
          decidedBy: { firstName: { en: 'principal' } },
        });
        expect(start).toHaveBeenCalledExactlyOnceWith('eraseStudentData', {
          taskQueue: 'data-erasure',
          workflowId: `data-erasure-${a.tenantId}-${id}`,
          args: [{ tenantId: a.tenantId, requestId: id }],
        });
      },
    );

    it('should refuse without a setup, and a setup that erases nothing', async () => {
      const inst = await createTestInstitute(result.db);
      const token = fx.tokenOf(inst);
      const home = await fx.family(inst);
      const { id } = await asked(home.token, home.child.id);
      const before = await fx.requestRow(id);
      expect(codeOf(await approve(token, id))).toBe(ErrorCode.ERASURE_POLICY_NOT_SET);
      await fx.setPolicy(inst, NONE);
      expect(codeOf(await approve(token, id))).toBe(ErrorCode.ERASURE_NOTHING_TO_ERASE);
      await fx.setPolicy(inst, {
        ...NONE,
        ADDRESSES: { enrolled: false, left: true },
      });
      expect(codeOf(await approve(token, id))).toBe(ErrorCode.ERASURE_NOTHING_TO_ERASE);
      expect(await fx.requestRow(id)).toEqual(before);
      expect(start).not.toHaveBeenCalled();
    });

    it('should approve once when two decide at the same time', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      const answers = await Promise.all([
        approve(principal.token, id),
        approve(adminToken, id),
        send(adminToken, REJECT, { id, reason: REASON }),
        send(home.token, WITHDRAW, { id }),
      ]);
      const refused = answers.filter((answer) => answer.errors);
      expect(refused).toHaveLength(3);
      for (const answer of refused) {
        expect(codeOf(answer)).toBe(ErrorCode.INVALID_STATE_TRANSITION);
      }
      const { status } = await fx.requestRow(id);
      expect(start).toHaveBeenCalledTimes(status === 'APPROVED' ? 1 : 0);
    });

    it('should refuse what the approver was not shown: another setup, another state', async () => {
      const inst = await createTestInstitute(result.db);
      await fx.setPolicy(inst);
      const token = fx.tokenOf(inst);
      const home = await fx.family(inst);
      const { id } = await asked(home.token, home.child.id);
      const before = await fx.requestRow(id);
      // Another admin saves the setup; the student leaves.
      await fx.setPolicy(inst, RECOMMENDED_ERASURE_ROWS, 2);
      expect(codeOf(await approve(token, id))).toBe(ErrorCode.CONCURRENT_MODIFICATION);
      await fx.asAdmin((tx) =>
        tx
          .update(studentProfiles)
          .set({ academicStatus: 'WITHDRAWN' })
          .where(eq(studentProfiles.id, home.child.id)),
      );
      expect(codeOf(await approve(token, id, { version: 2 }))).toBe(
        ErrorCode.CONCURRENT_MODIFICATION,
      );
      expect(await fx.requestRow(id)).toEqual(before);
      expect(start).not.toHaveBeenCalled();
      const done = await approve(token, id, { version: 2, state: 'LEFT' });
      expect(done.data?.approveDataErasureRequest.request.status).toBe('APPROVED');
    });

    it('should require what the approver was shown', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      for (const variables of [
        { id, state: 'ENROLLED' },
        { id, version: 1 },
      ]) {
        await expect(send(principal.token, APPROVE, variables)).rejects.toThrow('was not provided');
      }
      expect((await fx.requestRow(id)).status).toBe('PENDING');
    });

    it('should refuse whoever recorded it, by any membership of the person', async () => {
      const home = await fx.family(a);
      const { id } = await asked(principal.token, home.child.id);
      const page = await send<{ dataErasureRequest: Request }>(principal.token, ONE, { id });
      expect(page.data?.dataErasureRequest).toMatchObject({
        isOwnRequest: true,
        requesterStillLinked: null,
      });
      expect(codeOf(await approve(principal.token, id))).toBe(ErrorCode.ERASURE_OWN_REQUEST);
      const second = await fx.join(a, principal.userId, a.roleId);
      expect(codeOf(await approve(second.token, id))).toBe(ErrorCode.ERASURE_OWN_REQUEST);
      expect((await fx.requestRow(id)).status).toBe('PENDING');
      expect(start).not.toHaveBeenCalled();
      const other = await approve(adminToken, id);
      expect(other.data?.approveDataErasureRequest.request.status).toBe('APPROVED');
    });

    it('should refuse the guardian who asked, the one named and one only linked, in a staff role', async () => {
      const home = await fx.family(a);
      const linked = await fx.guardian(a, [home.child.id]);
      const named = await fx.guardian(a, [home.child.id]);
      const portal = await asked(home.token, home.child.id);
      const staffOf = async (person: Member) =>
        (await fx.join(a, person.userId, principal.roleId)).token;
      const asker = await staffOf(home);
      const relative = await staffOf(linked);
      for (const token of [asker, relative]) {
        const seen = await send<{ dataErasureRequest: Request }>(token, ONE, { id: portal.id });
        expect(seen.data?.dataErasureRequest.isOwnRequest).toBe(true);
        expect(codeOf(await approve(token, portal.id))).toBe(ErrorCode.ERASURE_OWN_REQUEST);
      }
      // Rejecting stays open to them.
      expect(
        (await send(relative, REJECT, { id: portal.id, reason: REASON })).errors,
      ).toBeUndefined();

      const written = await asked(clerk.token, home.child.id, {
        guardianProfileId: named.guardianProfileId,
      });
      // Named on it, also once the link is gone.
      await fx.asAdmin((tx) =>
        tx
          .update(studentGuardianLinks)
          .set({ deletedAt: new Date(), deletedBy: a.userId })
          .where(eq(studentGuardianLinks.guardianProfileId, named.guardianProfileId)),
      );
      expect(codeOf(await approve(await staffOf(named), written.id))).toBe(
        ErrorCode.ERASURE_OWN_REQUEST,
      );
      const stranger = await fx.member(a, 'principal');
      const free = await send<{ dataErasureRequest: Request }>(stranger.token, ONE, {
        id: written.id,
      });
      expect(free.data?.dataErasureRequest.isOwnRequest).toBe(false);
      expect((await approve(stranger.token, written.id)).errors).toBeUndefined();
    });

    it('should refuse a guardian whose link was removed, in a staff role', async () => {
      const home = await fx.family(a);
      const former = await fx.guardian(a, [home.child.id]);
      await fx.asAdmin((tx) =>
        tx
          .update(studentGuardianLinks)
          .set({ deletedAt: new Date(), deletedBy: a.userId })
          .where(eq(studentGuardianLinks.guardianProfileId, former.guardianProfileId)),
      );
      const { id } = await asked(home.token, home.child.id);
      const staff = await fx.join(a, former.userId, principal.roleId);
      const seen = await send<{ dataErasureRequest: Request }>(staff.token, ONE, { id });
      expect(seen.data?.dataErasureRequest.isOwnRequest).toBe(true);
      expect(codeOf(await approve(staff.token, id))).toBe(ErrorCode.ERASURE_OWN_REQUEST);
      expect((await fx.requestRow(id)).status).toBe('PENDING');
    });

    it('should refuse the student themself in a staff role, also after the studentship ended', async () => {
      const home = await fx.family(a, 'GRADUATED');
      const { id } = await asked(home.token, home.child.id);
      const staff = await fx.join(a, home.child.userId, principal.roleId);
      const check = async () => {
        const seen = await send<{ dataErasureRequest: Request }>(staff.token, ONE, { id });
        expect(seen.data?.dataErasureRequest.isOwnRequest).toBe(true);
        expect(codeOf(await approve(staff.token, id, { state: 'LEFT' }))).toBe(
          ErrorCode.ERASURE_OWN_REQUEST,
        );
        const shown = await send<{ dataErasurePreview: { items: object[] } }>(
          staff.token,
          PREVIEW,
          { id: home.child.id },
        );
        expect(shown.data?.dataErasurePreview.items).toContainEqual({
          key: 'GUARDIAN_DETAILS',
          ticked: true,
          erased: null,
          kept: null,
          reason: null,
        });
      };
      await check();
      await fx.asAdmin(async (tx) => {
        const ended = { deletedAt: new Date(), deletedBy: a.userId };
        await tx.update(memberships).set(ended).where(eq(memberships.id, home.child.membershipId));
        await tx.update(studentProfiles).set(ended).where(eq(studentProfiles.id, home.child.id));
      });
      await check();
      expect((await fx.requestRow(id)).status).toBe('PENDING');
      expect(start).not.toHaveBeenCalled();
      // Another student's request is nothing of theirs.
      const other = await fx.family(a);
      const free = await asked(other.token, other.child.id);
      expect((await approve(staff.token, free.id)).errors).toBeUndefined();
    });

    it('should not let another institute’s guardian link make a request one’s own', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      const parentElsewhere = await fx.guardian(b, [familyB.child.id]);
      const here = await fx.join(a, parentElsewhere.userId, principal.roleId);
      expect((await approve(here.token, id)).errors).toBeUndefined();
    });

    it('should run again one that is in progress, and leave a run that is going alone', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      await approve(principal.token, id);
      await fx.asAdmin((tx) =>
        tx
          .update(dataErasureRequests)
          .set({ status: 'IN_PROGRESS', startedAt: new Date() })
          .where(eq(dataErasureRequests.id, id)),
      );
      const before = await fx.requestRow(id);
      const again = await send<{ retryDataErasureRequest: Run }>(principal.token, RETRY, { id });
      expect(again.data?.retryDataErasureRequest).toMatchObject({
        run: 'STARTED',
        request: { status: 'IN_PROGRESS' },
      });
      expect(start).toHaveBeenLastCalledWith(
        'eraseStudentData',
        expect.objectContaining({ workflowId: `data-erasure-${a.tenantId}-${id}` }),
      );
      const log = vi.spyOn(Logger.prototype, 'log');
      start.mockRejectedValueOnce(
        new WorkflowExecutionAlreadyStartedError('started', id, 'eraseStudentData'),
      );
      const going = await send<{ retryDataErasureRequest: Run }>(principal.token, RETRY, { id });
      expect(going.data?.retryDataErasureRequest.run).toBe('ALREADY_RUNNING');
      expect(log).not.toHaveBeenCalledWith(`Erasure ${id} run started`);
      expect(await fx.requestRow(id)).toEqual(before);
    });

    it('should hold the setup and the student still until the approval commits', async () => {
      const inst = await createTestInstitute(result.db);
      await fx.setPolicy(inst);
      const token = fx.tokenOf(inst);
      const home = await fx.family(inst);
      const { id } = await asked(home.token, home.child.id);
      let approving: Promise<{ data?: { approveDataErasureRequest: Run } | null }> | undefined;
      let saving: Promise<unknown> | undefined;
      let saved = false;
      // The student is leaving in a transaction of its own; the approval waits for it, with the
      // setup already held, and a save waits for the approval.
      await fx.asAdmin(async (tx) => {
        await tx
          .update(studentProfiles)
          .set({ academicStatus: 'WITHDRAWN' })
          .where(eq(studentProfiles.id, home.child.id));
        approving = approve(token, id, { state: 'LEFT' });
        await new Promise((resolve) => setTimeout(resolve, 300));
        saving = send(token, SAVE, {
          input: { rows: rowsInput(NONE), expectedVersion: 1 },
        }).then(() => {
          saved = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(saved).toBe(false);
      });
      const done = await approving;
      await saving;
      expect(saved).toBe(true);
      expect(done?.data?.approveDataErasureRequest.request).toMatchObject({
        studentState: 'LEFT',
        policyVersion: 1,
        eraseItems: erasureItemsFor(RECOMMENDED_ERASURE_ROWS, 'LEFT'),
      });
    });

    it('should stay approved when the run cannot start, and start it by a retry', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      start.mockRejectedValueOnce(new Error('Temporal is down'));
      const done = await approve(principal.token, id);
      expect(done.data?.approveDataErasureRequest).toMatchObject({
        run: 'NOT_STARTED',
        request: { status: 'APPROVED' },
      });
      const log = vi.spyOn(Logger.prototype, 'log');
      const retried = await send<{ retryDataErasureRequest: Run }>(principal.token, RETRY, { id });
      expect(retried.data?.retryDataErasureRequest.run).toBe('STARTED');
      expect(log).toHaveBeenCalledWith(`Erasure ${id} run started`);
      expect(start).toHaveBeenCalledTimes(2);
    });

    it('should refuse a retry of a pending request', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      const answer = await send(principal.token, RETRY, { id });
      expect(codeOf(answer)).toBe(ErrorCode.INVALID_STATE_TRANSITION);
      expect((await fx.requestRow(id)).status).toBe('PENDING');
      expect(start).not.toHaveBeenCalled();
    });
  });

  describe('a custom role', () => {
    it('should be refused the decisions when its rule covers some students only', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      const roleId = await fx.role(a, [
        {
          action: 'manage',
          subject: 'DataErasureRequest',
          conditions: { studentProfileId: { $in: [home.child.id] } },
        },
      ]);
      const limited = await fx.join(a, await fx.person('Limited'), roleId);
      expect(codeOf(await approve(limited.token, id))).toBe(ErrorCode.FORBIDDEN);
      expect(codeOf(await send(limited.token, REJECT, { id, reason: REASON }))).toBe(
        ErrorCode.FORBIDDEN,
      );
      const other = await fx.family(a);
      expect(codeOf(await ask(limited.token, other.child.id))).toBe(ErrorCode.STUDENT_NOT_FOUND);
      expect(codeOf(await send(limited.token, PREVIEW, { id: other.child.id }))).toBe(
        ErrorCode.STUDENT_NOT_FOUND,
      );
    });
  });

  describe('impersonation', () => {
    it.each([
      ['full', false, ErrorCode.IMPERSONATION_OWN_ACCOUNT],
      ['view-only', true, ErrorCode.IMPERSONATION_READ_ONLY],
    ])('should refuse a %s session every write', async (_kind, readOnly, code) => {
      const home = await fx.family(a);
      const free = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      const before = await countOf(a.tenantId);
      const admin = { userId: a.userId, membershipId: a.membershipId, roleId: a.roleId };
      const asAdmin = await fx.impersonate(a, admin, readOnly);
      const asGuardian = await fx.impersonate(a, home, readOnly);
      const answers = [
        await ask(asAdmin, free.child.id),
        await ask(asGuardian, home.child.id),
        await send(asGuardian, WITHDRAW, { id }),
        await approve(asAdmin, id),
        await send(asAdmin, REJECT, { id, reason: REASON }),
        await send(asAdmin, RETRY, { id }),
        await send(asAdmin, SAVE, { input: { rows: rowsInput(NONE), expectedVersion: 1 } }),
      ];
      expect(answers.map(codeOf)).toEqual(answers.map(() => code));
      expect(await countOf(a.tenantId)).toBe(before);
      expect((await fx.requestRow(id)).status).toBe('PENDING');
      expect(start).not.toHaveBeenCalled();
    });
  });

  describe('setup', () => {
    it('should save, read back and count versions, and show the saver to staff only', async () => {
      const inst = await createTestInstitute(result.db);
      const token = fx.tokenOf(inst);
      const home = await fx.family(inst);
      expect(
        (await send<{ dataErasurePolicy: unknown }>(token, POLICY)).data?.dataErasurePolicy,
      ).toBeNull();
      const save = (rows: unknown, expectedVersion: number) =>
        send<{ saveDataErasurePolicy: { version: number } }>(token, SAVE, {
          input: { rows, expectedVersion },
        });
      expect((await save(rowsInput(), 0)).data?.saveDataErasurePolicy.version).toBe(1);
      const changed = { ...RECOMMENDED_ERASURE_ROWS, ADDRESSES: { enrolled: false, left: false } };
      expect((await save(rowsInput(changed), 1)).data?.saveDataErasurePolicy.version).toBe(2);
      for (const stale of [0, 1, 3]) {
        expect(codeOf(await save(rowsInput(), stale))).toBe(ErrorCode.CONCURRENT_MODIFICATION);
      }
      const read = await send<{ dataErasurePolicy: { version: number; rows: unknown } }>(
        token,
        POLICY,
      );
      expect(read.data?.dataErasurePolicy).toMatchObject({ version: 2, rows: rowsInput(changed) });
      const seen = await send<{ dataErasurePolicy: { savedBy: unknown; version: number } }>(
        home.token,
        POLICY,
      );
      expect(seen.data?.dataErasurePolicy).toMatchObject({ version: 2, savedBy: null });
    });

    it('should keep the version of a setup stored before the catalog had a row', async () => {
      const inst = await createTestInstitute(result.db);
      const token = fx.tokenOf(inst);
      const { PHOTO: _photo, ...older } = RECOMMENDED_ERASURE_ROWS;
      await fx.setPolicy(inst, older as ErasureRows, 4);
      const read = await send<{
        dataErasurePolicy: { version: number; rows: { key: string; enrolled: boolean }[] };
      }>(token, POLICY);
      expect(read.data?.dataErasurePolicy.version).toBe(4);
      expect(read.data?.dataErasurePolicy.rows[0]).toEqual({
        key: 'PHOTO',
        enrolled: false,
        left: false,
      });
      const save = (expectedVersion: number) =>
        send<{ saveDataErasurePolicy: { version: number } }>(token, SAVE, {
          input: { rows: rowsInput(), expectedVersion },
        });
      expect(codeOf(await save(0))).toBe(ErrorCode.CONCURRENT_MODIFICATION);
      expect((await save(4)).data?.saveDataErasurePolicy.version).toBe(5);
    });

    it('should save once when two save at the same time', async () => {
      const inst = await createTestInstitute(result.db);
      const token = fx.tokenOf(inst);
      const input = { rows: rowsInput(), expectedVersion: 0 };
      const answers = await Promise.all([
        send(token, SAVE, { input }),
        send(token, SAVE, { input }),
      ]);
      expect(answers.filter((answer) => answer.errors).map(codeOf)).toEqual([
        ErrorCode.CONCURRENT_MODIFICATION,
      ]);
    });

    it.each([
      ['a missing row', () => rowsInput().slice(1)],
      ['a repeated row', () => [...rowsInput().slice(0, -1), rowsInput()[0]]],
      ['a row twice beside a full list', () => [...rowsInput(), rowsInput()[0]]],
      [
        'a row erased while enrolled and kept after leaving',
        () =>
          rowsInput().map((row, i) => (i === 0 ? { ...row, enrolled: true, left: false } : row)),
      ],
    ])('should refuse %s', async (_label, rows) => {
      const before = (await send(adminToken, POLICY)).data;
      expect(
        codeOf(await send(adminToken, SAVE, { input: { rows: rows(), expectedVersion: 1 } })),
      ).toBe(ErrorCode.ERASURE_POLICY_INVALID);
      expect((await send(adminToken, POLICY)).data).toEqual(before);
    });

    it('should refuse the principal and leave another institute as it is', async () => {
      const inst = await createTestInstitute(result.db);
      const token = fx.tokenOf(inst);
      const theirs = async () =>
        (
          await fx.asAdmin((tx) =>
            tx
              .select({ policy: instituteConfigs.erasurePolicy })
              .from(instituteConfigs)
              .where(eq(instituteConfigs.tenantId, b.tenantId)),
          )
        )[0];
      const before = await theirs();
      expect(
        codeOf(
          await send(principal.token, SAVE, { input: { rows: rowsInput(), expectedVersion: 1 } }),
        ),
      ).toBe(ErrorCode.FORBIDDEN);
      await send(token, SAVE, { input: { rows: rowsInput(NONE), expectedVersion: 0 } });
      expect(await theirs()).toEqual(before);
    });
  });

  describe('preview', () => {
    it('should count what is held and say what the setup erases now', async () => {
      const home = await fx.family(a);
      await fx.asAdmin((tx) =>
        tx.insert(userAddresses).values({
          tenantId: a.tenantId,
          userId: home.child.userId,
          type: 'CURRENT',
          line1: '1 Street',
          city: 'Pune',
          state: 'MH',
          postalCode: '411001',
          ...BY,
        }),
      );
      const seen = await send<{
        dataErasurePreview: {
          policySet: boolean;
          studentState: string;
          policyVersion: number | null;
          items: { key: string; ticked: boolean; erased: number | null; kept: number | null }[];
        };
      }>(home.token, PREVIEW, { id: home.child.id });
      const preview = seen.data?.dataErasurePreview;
      expect(preview).toMatchObject({
        policySet: true,
        policyVersion: 1,
        studentState: 'ENROLLED',
      });
      expect(preview?.items.map(({ key }) => key)).toEqual([...ERASURE_ROW_KEYS]);
      const rowOf = (key: string, ticked: boolean) => ({
        key,
        ticked,
        erased: null,
        kept: null,
        reason: ticked ? null : 'SETUP',
      });
      const now = erasureItemsFor(RECOMMENDED_ERASURE_ROWS, 'ENROLLED');
      expect(preview?.items).toEqual(ERASURE_ROW_KEYS.map((key) => rowOf(key, now.includes(key))));
      await asked(home.token, home.child.id);
      const decided = await send<{ dataErasurePreview: { items: object[] } }>(adminToken, PREVIEW, {
        id: home.child.id,
      });
      expect(decided.data?.dataErasurePreview.items).toContainEqual({
        ...rowOf('ADDRESSES', false),
        erased: 0,
        kept: 1,
      });
      expect(preview?.items.filter(({ ticked }) => ticked).map(({ key }) => key)).toEqual(
        erasureItemsFor(RECOMMENDED_ERASURE_ROWS, 'ENROLLED'),
      );
      const other = await fx.family(a);
      expect(codeOf(await send(home.token, PREVIEW, { id: other.child.id }))).toBe(
        ErrorCode.STUDENT_NOT_FOUND,
      );
    });

    it('should list nothing before the setup', async () => {
      const inst = await createTestInstitute(result.db);
      const home = await fx.family(inst);
      const seen = await send<{ dataErasurePreview: unknown }>(home.token, PREVIEW, {
        id: home.child.id,
      });
      expect(seen.data?.dataErasurePreview).toEqual({
        studentState: 'ENROLLED',
        policySet: false,
        policyVersion: null,
        items: [],
      });
    });
  });

  describe('what the preview tells of the person’s other records', () => {
    interface Preview {
      items: { key: string; erased: number | null; kept: number | null; reason: string | null }[];
    }
    const previewOf = async (token: string, studentProfileId: string): Promise<Preview> => {
      const res = await send<{ dataErasurePreview: Preview }>(token, PREVIEW, {
        id: studentProfileId,
      });
      if (!res.data) throw new Error(`no preview: ${JSON.stringify(res.errors)}`);
      return res.data.dataErasurePreview;
    };
    const item = (preview: Preview, key: string) => preview.items.find((one) => one.key === key);
    /** Whether the reader gets numbers: of every row, or of none and no reason but the setup. */
    const counted = async (token: string, studentProfileId: string) => {
      const { items } = await previewOf(token, studentProfileId);
      expect(items.map(({ key }) => key)).toEqual([...ERASURE_ROW_KEYS]);
      const numbers = items.filter(({ erased, kept }) => erased !== null || kept !== null);
      if (numbers.length === 0) {
        expect(items.filter(({ reason }) => reason !== null && reason !== 'SETUP')).toEqual([]);
        return false;
      }
      expect(numbers).toHaveLength(ERASURE_ROW_KEYS.length);
      return true;
    };
    const limitedTo = async (studentProfileId: string) =>
      fx.join(
        a,
        await fx.person('Limited'),
        await fx.role(a, [
          {
            action: 'manage',
            subject: 'DataErasureRequest',
            conditions: { studentProfileId: { $in: [studentProfileId] } },
          },
        ]),
      );

    /** What the institute holds of the person. */
    const addPersonal = (userId: string, { tenantId, userId: author }: TestInstitute) =>
      fx.asAdmin(async (tx) => {
        const by = { createdBy: author, updatedBy: author };
        await tx.insert(userAddresses).values({
          tenantId,
          userId,
          type: 'CURRENT',
          line1: '1 Street',
          city: 'Pune',
          state: 'MH',
          postalCode: '411001',
          ...by,
        });
        await tx.insert(userDocuments).values([
          { tenantId, userId, type: 'INCOME_CERTIFICATE', ...by },
          { tenantId, userId, type: 'PASSPORT_PHOTO', ...by },
        ]);
      });

    /** The other institute's membership, with its photo, number, document and address of the person. */
    async function joinElsewhere(child: Family['child']) {
      await fx.join(b, child.userId, b.roleId);
      await fx.asAdmin(async (tx) => {
        await tx
          .update(tenantUserProfiles)
          .set({ bloodGroup: 'O+' })
          .where(
            and(
              eq(tenantUserProfiles.userId, child.userId),
              eq(tenantUserProfiles.tenantId, b.tenantId),
            ),
          );
        await tx.insert(userIdentifiers).values({
          tenantId: b.tenantId,
          userId: child.userId,
          type: 'PASSPORT',
          valuePlain: randomUUID().slice(0, 8),
          ...BY,
        });
        await tx.insert(userDocuments).values({
          tenantId: b.tenantId,
          userId: child.userId,
          type: 'INCOME_CERTIFICATE',
          createdBy: b.userId,
          updatedBy: b.userId,
        });
        await tx.insert(userAddresses).values({
          tenantId: b.tenantId,
          userId: child.userId,
          type: 'PERMANENT',
          line1: '2 Street',
          city: 'Pune',
          state: 'MH',
          postalCode: '411001',
          createdBy: b.userId,
          updatedBy: b.userId,
        });
      });
    }

    const ARRANGED = {
      plain: async () => undefined,
      'a second role here': async ({ child }: Family) => {
        await fx.join(a, child.userId, a.roleId);
      },
      'a second institute': async ({ child }: Family) => joinElsewhere(child),
      'another guardian': async ({ child }: Family) => {
        await fx.guardian(a, [child.id]);
      },
      'another child of who asks': async ({ guardianProfileId }: Family) => {
        await fx.link(a, (await fx.student(a, 'ENROLLED')).id, guardianProfileId);
      },
      'a scan of the Aadhaar card': async ({ child }: Family) => {
        await fx.asAdmin((tx) =>
          tx.insert(userDocuments).values({
            tenantId: a.tenantId,
            userId: child.userId,
            type: 'AADHAAR_CARD',
            createdBy: a.userId,
            updatedBy: a.userId,
          }),
        );
      },
    };

    it('should be the same for whoever may not decide, and tell the difference to who may', async () => {
      const hidden: string[] = [];
      const whole = new Map<string, string>();
      for (const [name, arrange] of Object.entries(ARRANGED)) {
        const home = await fx.family(a, 'WITHDRAWN');
        const { id, userId } = home.child;
        await addPersonal(userId, a);
        await fx.asAdmin((tx) =>
          tx.insert(userIdentifiers).values({
            tenantId: a.tenantId,
            userId,
            type: 'PASSPORT',
            valuePlain: randomUUID().slice(0, 8),
            ...BY,
          }),
        );
        await arrange(home);
        const limited = await limitedTo(id);
        const former = await fx.guardian(a, [id]);
        await fx.asAdmin((tx) =>
          tx
            .update(studentGuardianLinks)
            .set({ deletedAt: new Date(), deletedBy: a.userId })
            .where(eq(studentGuardianLinks.guardianProfileId, former.guardianProfileId)),
        );
        const formerGuardian = await fx.join(a, former.userId, principal.roleId);
        const asker = await fx.join(a, home.userId, principal.roleId);
        const always = {
          guardian: home.token,
          clerk: clerk.token,
          'conditional approver': limited.token,
          impersonator: await fx.impersonate(a, a),
          'read-only impersonator': await fx.impersonate(a, a, true),
          'approver who is the guardian': asker.token,
          'approver who was a guardian': formerGuardian.token,
        };
        const look = async (readers: Record<string, string>) => {
          for (const [reader, token] of Object.entries(readers)) {
            const seen = await previewOf(token, id);
            expect(await counted(token, id), `${name}: ${reader}`).toBe(false);
            hidden.push(JSON.stringify(seen));
          }
        };
        // Nothing is pending: nobody decides.
        await look({ ...always, approver: principal.token, admin: adminToken });
        const portal = await asked(home.token, id);
        await look(always);
        expect(await counted(principal.token, id)).toBe(true);
        const shown = await previewOf(adminToken, id);
        expect(await previewOf(principal.token, id)).toEqual(shown);
        whole.set(name, JSON.stringify(shown));
        await send(home.token, WITHDRAW, { id: portal.id });
        await asked(principal.token, id);
        await look({ ...always, 'approver who recorded it': principal.token });
        expect(await counted(adminToken, id)).toBe(true);
        const self = await fx.join(a, userId, principal.roleId);
        await look({ 'approver who is the student': self.token });
      }
      expect(new Set(hidden).size).toBe(1);
      const { plain: base, ...others } = Object.fromEntries(whole);
      expect(
        Object.entries(others)
          .filter(([, shown]) => shown === base)
          .map(([name]) => name),
      ).toEqual(['a second institute']);
      const role = JSON.parse(whole.get('a second role here') ?? '') as Preview;
      for (const key of ['PHOTO', 'OPTIONAL_IDENTITY_NUMBERS', 'OTHER_DOCUMENTS', 'ADDRESSES']) {
        expect(item(role, key)).toMatchObject({ erased: 0, kept: 1, reason: 'SHARED' });
      }
    }, 120_000);

    it('should count the same in each institute of a person who studied in both', async () => {
      const here = await fx.family(a, 'WITHDRAWN');
      await addPersonal(here.child.userId, a);
      const there = await fx.enrol(b, here.child.userId, 'WITHDRAWN');
      const guardianThere = await fx.guardian(b, [there.id]);
      await addPersonal(here.child.userId, b);
      await asked(here.token, here.child.id);
      await asked(guardianThere.token, there.id);
      const mine = await previewOf(adminToken, here.child.id);
      expect(item(mine, 'OTHER_DOCUMENTS')).toMatchObject({ erased: 1, kept: 0 });
      expect(item(mine, 'ADDRESSES')).toMatchObject({ erased: 1, kept: 0 });
      expect(await previewOf(fx.tokenOf(b), there.id)).toEqual(mine);
    });

    it('should count the details of the guardian who asked, portal or written', async () => {
      const home = await fx.family(a, 'WITHDRAWN');
      await fx.guardian(a, [home.child.id]);
      const details = async () =>
        item(await previewOf(adminToken, home.child.id), 'GUARDIAN_DETAILS');
      const portal = await asked(home.token, home.child.id);
      const one = { erased: 1, kept: 1, reason: 'OTHER_GUARDIAN' };
      expect(await details()).toMatchObject(one);
      await send(home.token, WITHDRAW, { id: portal.id });
      const named = await asked(principal.token, home.child.id, {
        guardianProfileId: home.guardianProfileId,
      });
      expect(await details()).toMatchObject(one);
      await send(principal.token, WITHDRAW, { id: named.id });
      await asked(principal.token, home.child.id);
      expect(await details()).toMatchObject({ erased: 0, kept: 2, reason: 'OTHER_GUARDIAN' });
    });

    it.each(['APPROVED', 'REJECTED', 'WITHDRAWN'] as const)(
      'should give no numbers once the request is %s',
      async (status) => {
        const home = await fx.family(a, 'WITHDRAWN');
        const { id } = await asked(home.token, home.child.id);
        expect(await counted(principal.token, home.child.id)).toBe(true);
        const answer =
          status === 'APPROVED'
            ? await approve(principal.token, id, { state: 'LEFT' })
            : status === 'REJECTED'
              ? await send(principal.token, REJECT, { id, reason: REASON })
              : await send(home.token, WITHDRAW, { id });
        expect(answer.errors).toBeUndefined();
        expect(await counted(principal.token, home.child.id)).toBe(false);
      },
    );

    it('should give no numbers by another student’s request, nor by one in another institute', async () => {
      const home = await fx.family(a, 'WITHDRAWN');
      const other = await fx.family(a, 'WITHDRAWN');
      await asked(other.token, other.child.id);
      expect(await counted(principal.token, home.child.id)).toBe(false);
      // The same person studies in the other institute, and a request is pending there.
      const there = await fx.join(b, home.child.userId, b.roleId);
      await fx.asAdmin(async (tx) => {
        const [profile] = await tx
          .insert(studentProfiles)
          .values({
            tenantId: b.tenantId,
            userId: home.child.userId,
            membershipId: there.membershipId,
            admissionNumber: `ERA-${randomUUID().slice(0, 8)}`,
            admissionDate: '2025-04-01',
            admissionType: 'NEW',
            socialCategory: 'GENERAL',
            ...BY,
          })
          .returning({ id: studentProfiles.id });
        await tx.insert(dataErasureRequests).values({
          tenantId: b.tenantId,
          studentProfileId: profile.id,
          requestedByMembershipId: b.membershipId,
          channel: 'WRITTEN',
          dueAt: new Date(Date.now() + 86_400_000),
          ...BY,
        });
      });
      expect(await counted(principal.token, home.child.id)).toBe(false);
    });

    it('should give no numbers to whoever recorded it, a conditional role, or an impersonator', async () => {
      const home = await fx.family(a, 'WITHDRAWN');
      await asked(principal.token, home.child.id);
      expect(await counted(principal.token, home.child.id)).toBe(false);
      expect(await counted(adminToken, home.child.id)).toBe(true);
      const roleId = await fx.role(a, [
        {
          action: 'manage',
          subject: 'DataErasureRequest',
          conditions: { studentProfileId: { $in: [home.child.id] } },
        },
      ]);
      const limited = await fx.join(a, await fx.person('Limited'), roleId);
      expect(await counted(limited.token, home.child.id)).toBe(false);
      const admin = { userId: a.userId, membershipId: a.membershipId, roleId: a.roleId };
      for (const readOnly of [false, true]) {
        const token = await fx.impersonate(a, admin, readOnly);
        expect(await counted(token, home.child.id)).toBe(false);
      }
    });
  });

  describe('switched off', () => {
    beforeEach(() => {
      const config = result.app.get(ConfigService);
      const get = config.get.bind(config) as (key: string, fallback?: unknown) => unknown;
      vi.spyOn(config, 'get').mockImplementation(((key: string, fallback?: unknown) =>
        key === 'DATA_ERASURE_EXECUTION' ? undefined : get(key, fallback)) as typeof config.get);
    });

    it('should refuse approving and retrying before any write, and keep the rest open', async () => {
      const home = await fx.family(a);
      const { id } = await asked(home.token, home.child.id);
      const before = await fx.requestRow(id);
      for (const answer of [
        await approve(principal.token, id),
        await send(principal.token, RETRY, { id }),
      ]) {
        expect(codeOf(answer)).toBe(ErrorCode.ERASURE_NOT_AVAILABLE);
      }
      expect(await fx.requestRow(id)).toEqual(before);
      expect(start).not.toHaveBeenCalled();
      expect((await send(home.token, AVAILABLE)).data).toEqual({
        dataErasureAvailability: { executionEnabled: false, policySet: true },
      });
      expect((await send(home.token, PREVIEW, { id: home.child.id })).errors).toBeUndefined();
      expect((await send(adminToken, REJECT, { id, reason: REASON })).errors).toBeUndefined();
      const second = await asked(home.token, home.child.id);
      expect((await send(home.token, WITHDRAW, { id: second.id })).errors).toBeUndefined();
      const inst = await createTestInstitute(result.db);
      expect(
        (await send(fx.tokenOf(inst), SAVE, { input: { rows: rowsInput(), expectedVersion: 0 } }))
          .errors,
      ).toBeUndefined();
    });
  });

  it('should keep what people typed out of the audit log', async () => {
    const emit = vi.spyOn(result.app.get(AuditEmitter), 'emit');
    const home = await fx.family(a);
    const note = `Private note ${randomUUID()}`;
    const reason = `Private reason ${randomUUID()}`;
    const { id } = await asked(home.token, home.child.id, { erasureRequestNote: note });
    await ask(home.token, home.child.id, { erasureRequestNote: note });
    await send(principal.token, REJECT, { id, reason });
    await send(principal.token, REJECT, { id, reason });
    await vi.waitFor(() => expect(emit.mock.calls.length).toBeGreaterThanOrEqual(4));
    const logged = JSON.stringify(emit.mock.calls);
    expect(logged).not.toContain(note);
    expect(logged).not.toContain(reason);
  });

  it('should give the default roles what the screens need', () => {
    const subjects = (role: keyof typeof DEFAULT_ROLE_ABILITIES) =>
      DEFAULT_ROLE_ABILITIES[role]
        .filter((rule) => rule.subject === 'DataErasureRequest')
        .map((rule) => `${String(rule.action)}${rule.conditions ? ' (some)' : ''}`);
    expect(subjects('principal')).toEqual(['manage']);
    expect(subjects('admin_clerk')).toEqual(['create', 'read']);
    expect(subjects('parent')).toEqual(['create (some)', 'read (some)', 'withdraw (some)']);
    const others = Object.keys(DEFAULT_ROLE_ABILITIES).filter(
      (role) => !['principal', 'admin_clerk', 'parent'].includes(role),
    ) as (keyof typeof DEFAULT_ROLE_ABILITIES)[];
    expect(others.flatMap(subjects)).toEqual([]);
  });

  it('should not read a request removed from the table', async () => {
    const home = await fx.family(a);
    const { id } = await asked(home.token, home.child.id);
    await fx.asAdmin((tx) =>
      tx
        .update(dataErasureRequests)
        .set({ deletedAt: new Date(), deletedBy: a.userId })
        .where(and(eq(dataErasureRequests.id, id), eq(dataErasureRequests.tenantId, a.tenantId))),
    );
    for (const [query, variables] of [
      [ONE, { id }],
      [APPROVE, { id, version: 1, state: 'ENROLLED' }],
      [REJECT, { id, reason: REASON }],
    ] as const) {
      expect(codeOf(await send(principal.token, query, variables))).toBe(
        ErrorCode.ERASURE_REQUEST_NOT_FOUND,
      );
    }
  });
});
