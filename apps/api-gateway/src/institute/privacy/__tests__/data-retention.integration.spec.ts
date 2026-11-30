/**
 * ROV-172: the institute admin sets how long closed enquiries and applications that did not lead
 * to an admission are kept. Both periods are off until then.
 */
import { randomUUID } from 'node:crypto';
import { AuditEmitter } from '@roviq/audit';
import {
  type DataRetention,
  DEFAULT_ROLE_ABILITIES,
  type DefaultRole,
  ErrorCode,
} from '@roviq/common-types';
import {
  type DrizzleDB,
  enquiries,
  instituteConfigs,
  memberships,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  users,
  withAdmin,
} from '@roviq/database';
import {
  createInstituteToken,
  createIntegrationApp,
  createPlatformToken,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../../app/app.module';
import { RetentionErasureRepository } from '../../data-erasure/retention-erasure.repository';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const LONG_AGO = new Date('2020-01-01T00:00:00.000Z');
const FIELDS = 'closedEnquiryMonths nonAdmittedApplicationDays erasedEnquiries erasedApplications';
const READ = `{ dataRetention { ${FIELDS} } }`;
const PREVIEW = /* GraphQL */ `
  query Preview($input: DataRetentionInput!) {
    dataRetentionPreview(input: $input) { enquiries applications }
  }
`;
const UPDATE = /* GraphQL */ `
  mutation Update($input: DataRetentionInput!) { updateDataRetention(input: $input) { ${FIELDS} } }
`;
const OFF = {
  closedEnquiryMonths: null,
  nonAdmittedApplicationDays: null,
  erasedEnquiries: 0,
  erasedApplications: 0,
};
const ON = { closedEnquiryMonths: 24, nonAdmittedApplicationDays: 365 };

interface Retention {
  closedEnquiryMonths: number | null;
  nonAdmittedApplicationDays: number | null;
  erasedEnquiries: number;
  erasedApplications: number;
}

describe('retention periods (ROV-172)', () => {
  let result: IntegrationAppResult;
  let inst: TestInstitute;
  let token: string;

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx('test:data-retention'), fn);
  const tokenOf = (of: TestInstitute) =>
    createInstituteToken({
      sub: of.userId,
      tenantId: of.tenantId,
      membershipId: of.membershipId,
      roleId: of.roleId,
    });
  const read = async (as = token) =>
    (await gqlRequest<{ dataRetention: Retention }>(result.httpServer, { query: READ, token: as }))
      .data?.dataRetention;
  const update = (input: Record<string, unknown>, as = token) =>
    gqlRequest<{ updateDataRetention: Retention }>(result.httpServer, {
      query: UPDATE,
      variables: { input },
      token: as,
    });
  const preview = async (input: Record<string, unknown>) =>
    (
      await gqlRequest<{ dataRetentionPreview: { enquiries: number; applications: number } }>(
        result.httpServer,
        { query: PREVIEW, variables: { input }, token },
      )
    ).data?.dataRetentionPreview;
  const stored = (of = inst) =>
    asAdmin((tx) =>
      tx
        .select({
          openingTime: instituteConfigs.openingTime,
          dataRetention: instituteConfigs.dataRetention,
        })
        .from(instituteConfigs)
        .where(eq(instituteConfigs.tenantId, of.tenantId)),
    );
  const addEnquiry = (of = inst, closedAt = LONG_AGO) =>
    asAdmin((tx) =>
      tx.insert(enquiries).values({
        tenantId: of.tenantId,
        studentName: 'Asha',
        classRequested: 'Class 1',
        parentName: 'Sunita',
        parentPhone: '9812345678',
        status: 'LOST',
        closedAt,
        ...BY,
      }),
    );

  /** A member of the institute holding a default role. */
  async function tokenWithRole(role: DefaultRole): Promise<string> {
    return asAdmin(async (tx) => {
      const name = `ret_${randomUUID().slice(0, 12)}`;
      const [row] = await tx
        .insert(roles)
        .values({
          tenantId: inst.tenantId,
          name: { en: name },
          abilities: DEFAULT_ROLE_ABILITIES[role],
          ...BY,
        })
        .returning({ id: roles.id });
      const [user] = await tx
        .insert(users)
        .values({ email: `${name}@test.local`, username: name, passwordHash: 'not-a-hash', ...BY })
        .returning({ id: users.id });
      const [membership] = await tx
        .insert(memberships)
        .values({ userId: user.id, roleId: row.id, tenantId: inst.tenantId, abilities: [], ...BY })
        .returning({ id: memberships.id });
      return createInstituteToken({
        sub: user.id,
        tenantId: inst.tenantId,
        membershipId: membership.id,
        roleId: row.id,
      });
    });
  }

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
  });
  afterAll(async () => {
    await result?.close();
  });
  beforeEach(async () => {
    inst = await createTestInstitute(result.db);
    token = tokenOf(inst);
  });

  it('should be off until it is set', async () => {
    expect(await read()).toEqual(OFF);
    expect((await stored()).every((row) => row.dataRetention === null)).toBe(true);
  });

  it('should store the periods for the institute only and leave its other settings', async () => {
    const other = await createTestInstitute(result.db);
    await asAdmin(async (tx) => {
      await tx
        .insert(instituteConfigs)
        .values({ tenantId: inst.tenantId, openingTime: '08:15:00', ...BY })
        .onConflictDoNothing();
      await tx
        .update(instituteConfigs)
        .set({ openingTime: '08:15:00' })
        .where(eq(instituteConfigs.tenantId, inst.tenantId));
    });

    const res = await update(ON);

    expect(res.data?.updateDataRetention).toEqual({ ...OFF, ...ON });
    expect(await read()).toEqual({ ...OFF, ...ON });
    expect(await stored()).toEqual([{ openingTime: '08:15:00', dataRetention: ON }]);
    expect(await read(tokenOf(other))).toEqual(OFF);
  });

  it.each([
    ['null', { closedEnquiryMonths: null, nonAdmittedApplicationDays: null }],
    ['left out', {}],
  ])('should switch a period off with %s', async (_label, input) => {
    await update(ON);
    expect((await update(input)).data?.updateDataRetention).toEqual(OFF);
    expect((await stored())[0].dataRetention).toEqual({
      closedEnquiryMonths: null,
      nonAdmittedApplicationDays: null,
    } satisfies DataRetention);
  });

  it.each([
    { closedEnquiryMonths: 6, nonAdmittedApplicationDays: 90 },
    { closedEnquiryMonths: 120, nonAdmittedApplicationDays: 3650 },
  ])('should accept the bounds %o', async (input) => {
    expect((await update(input)).data?.updateDataRetention).toMatchObject(input);
  });

  it.each([
    { closedEnquiryMonths: 5 },
    { closedEnquiryMonths: 121 },
    { nonAdmittedApplicationDays: 89 },
    { nonAdmittedApplicationDays: 3651 },
    { closedEnquiryMonths: 0 },
    { closedEnquiryMonths: 24, nonAdmittedApplicationDays: -1 },
  ])('should refuse %o and keep what was stored', async (input) => {
    await update(ON);
    const res = await update(input);
    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.DATA_RETENTION_INVALID);
    expect((await stored())[0].dataRetention).toEqual(ON);
    const previewed = await gqlRequest(result.httpServer, {
      query: PREVIEW,
      variables: { input },
      token,
    });
    expect(previewed.errors?.[0]?.extensions?.code).toBe(ErrorCode.DATA_RETENTION_INVALID);
  });

  it.each([
    'principal',
    'admin_clerk',
    'class_teacher',
    'accountant',
    'student',
    'parent',
  ] as const)('should refuse the role %s', async (role) => {
    const as = await tokenWithRole(role);
    for (const request of [
      { query: READ },
      { query: PREVIEW, variables: { input: ON } },
      { query: UPDATE, variables: { input: ON } },
    ]) {
      const res = await gqlRequest(result.httpServer, { ...request, token: as });
      expect(res.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    }
    expect(await read()).toEqual(OFF);
  });

  it('should refuse a token of another scope', async () => {
    const as = createPlatformToken({ sub: randomUUID(), membershipId: randomUUID() });
    for (const request of [{ query: READ }, { query: UPDATE, variables: { input: ON } }]) {
      const res = await gqlRequest(result.httpServer, { ...request, token: as });
      expect(res.errors).toHaveLength(1);
      expect(res.data ?? null).toBeNull();
    }
  });

  it('should preview what the job would erase, for this institute only, and change nothing', async () => {
    const other = await createTestInstitute(result.db);
    await addEnquiry();
    await addEnquiry();
    await addEnquiry(inst, new Date());
    await addEnquiry(other);

    expect(await preview({ closedEnquiryMonths: 6 })).toEqual({ enquiries: 2, applications: 0 });
    expect(await preview({})).toEqual({ enquiries: 0, applications: 0 });
    expect(await read()).toEqual(OFF);

    await update({ closedEnquiryMonths: 6 });
    const repo = new RetentionErasureRepository(result.db);
    expect(await repo.eraseEnquiries(inst.tenantId, new Date(), 100)).toBe(2);
    expect(await read()).toMatchObject({ erasedEnquiries: 2, erasedApplications: 0 });
    expect(await preview({ closedEnquiryMonths: 6 })).toEqual({ enquiries: 0, applications: 0 });
    expect(await read(tokenOf(other))).toEqual(OFF);
  });

  it('should count what was erased also after the periods are off again', async () => {
    await addEnquiry();
    await update({ closedEnquiryMonths: 6 });
    await new RetentionErasureRepository(result.db).eraseEnquiries(inst.tenantId, new Date(), 100);
    await update({});
    expect(await read()).toEqual({ ...OFF, erasedEnquiries: 1 });
  });

  it('should tell the audit log the periods', async () => {
    const emit = vi.spyOn(result.app.get(AuditEmitter), 'emit').mockResolvedValue(undefined);
    await update(ON);
    await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(1));
    expect(emit.mock.calls[0][0]).toMatchObject({
      action: 'updateDataRetention',
      metadata: { input: { input: ON } },
    });
    emit.mockRestore();
  });
});
