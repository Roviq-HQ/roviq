/**
 * Who is told when a reseller is deleted (ROV-294), against real PostgreSQL: one event per moved
 * institute, naming the active holders of that institute's admin role and nobody else.
 */
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { DefaultRoles, ErrorCode } from '@roviq/common-types';
import {
  institutes,
  memberships,
  mkAdminCtx,
  resellers,
  roles,
  SYSTEM_USER_ID,
  users,
  withAdmin,
} from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS, type EventPayload } from '@roviq/nats-jetstream';
import { REDIS_CLIENT } from '@roviq/redis';
import {
  cleanupTestInstitute,
  cleanupTestReseller,
  cleanupTestTeacher,
  createInMemoryRedis,
  createInstituteToken,
  createIntegrationApp,
  createPlatformToken,
  createTestInstitute,
  createTestReseller,
  createTestTeacher,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
  type TestTeacher,
} from '@roviq/testing/integration';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../../app/app.module.ts';

const SUBJECT = EVENT_PATTERNS.NOTIFICATION.RESELLER_DELETED;
const DAY_MS = 24 * 60 * 60 * 1000;
const DELETE = `mutation($id: String!) { adminDeleteReseller(resellerId: $id) { id status } }`;
const by = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

describe('Notice of a deleted reseller (integration)', () => {
  let result: IntegrationAppResult;
  const createdResellers: TestReseller[] = [];
  const createdInstitutes: TestInstitute[] = [];
  const people: TestTeacher[] = [];

  const platformToken = createPlatformToken({
    sub: SEED_IDS.USER_ADMIN,
    membershipId: randomUUID(),
    roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
  });

  const admin = <T>(fn: Parameters<typeof withAdmin<T>>[2]) =>
    withAdmin(result.db, mkAdminCtx('test:reseller-deleted-notice'), fn);

  async function suspendedReseller(): Promise<TestReseller> {
    const reseller = await createTestReseller(result.db);
    createdResellers.push(reseller);
    await admin((tx) =>
      tx
        .update(resellers)
        .set({ status: 'SUSPENDED', suspendedAt: new Date(Date.now() - 31 * DAY_MS) })
        .where(eq(resellers.id, reseller.resellerId)),
    );
    return reseller;
  }

  async function institute(resellerId: string): Promise<TestInstitute> {
    const created = await createTestInstitute(result.db, { resellerId });
    createdInstitutes.push(created);
    return created;
  }

  /** The seeded admin role; `name` and `isDefault` make it another role. */
  async function adminRole(tenantId: string, isDefault = true, name = {}): Promise<string> {
    const [role] = await admin((tx) =>
      tx
        .insert(roles)
        .values({
          ...by,
          tenantId,
          scope: 'institute',
          name: { en: DefaultRoles.InstituteAdmin, ...name },
          abilities: [],
          isDefault,
        })
        .returning({ id: roles.id }),
    );
    assert(role);
    return role.id;
  }

  /** A member of the institute with that role, or with a teacher's when none is given. */
  async function member(tenantId: string, roleId?: string): Promise<TestTeacher> {
    const created = await createTestTeacher(result.db, tenantId);
    people.push(created);
    if (roleId) await set(created, { roleId });
    return created;
  }

  const set = (who: TestTeacher, values: Partial<typeof memberships.$inferInsert>) =>
    admin((tx) => tx.update(memberships).set(values).where(eq(memberships.id, who.membershipId)));

  /** Deletes as `token` and returns the notices emitted. */
  async function deleteReseller(reseller: TestReseller, token: string) {
    const emit = vi.spyOn(result.app.get(EventBusService), 'emit');
    const response = await gqlRequest(result.httpServer, {
      query: DELETE,
      variables: { id: reseller.resellerId },
      token,
    });
    const notices = emit.mock.calls.flatMap(([pattern, payload]) =>
      pattern === SUBJECT ? [payload as EventPayload<typeof SUBJECT>] : [],
    );
    return { response, notices };
  }

  beforeAll(async () => {
    result = await createIntegrationApp({
      modules: [AppModule],
      overrides: [{ provide: REDIS_CLIENT, useValue: createInMemoryRedis() }],
    });
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    for (const created of createdInstitutes) await cleanupTestInstitute(result.db, created);
    for (const person of people) await cleanupTestTeacher(result.db, person);
    for (const reseller of createdResellers) await cleanupTestReseller(result.db, reseller);
    await result?.close();
  });

  it("names each institute's own active admins, in one event per institute", async () => {
    const reseller = await suspendedReseller();
    const [a, b, trashed, other] = [
      await institute(reseller.resellerId),
      await institute(reseller.resellerId),
      await institute(reseller.resellerId),
      await institute((await suspendedReseller()).resellerId),
    ];
    const roleA = await adminRole(a.tenantId);
    const roleB = await adminRole(b.tenantId);
    const admins = [await member(a.tenantId, roleA), await member(a.tenantId, roleA)];
    const adminB = await member(b.tenantId, roleB);

    // None of these is told: teachers, students, guardians, a left or deleted membership, a locked account, a role
    // an institute named the same, a deleted institute, another reseller's institute.
    await member(a.tenantId);
    for (const en of [DefaultRoles.ClassTeacher, DefaultRoles.Student, DefaultRoles.Parent]) {
      await member(a.tenantId, await adminRole(a.tenantId, true, { en }));
    }
    await set(await member(a.tenantId, roleA), { status: 'SUSPENDED' });
    await set(await member(a.tenantId, roleA), {
      deletedAt: new Date(),
      deletedBy: SYSTEM_USER_ID,
    });
    const locked = await member(a.tenantId, roleA);
    await admin((tx) =>
      tx.update(users).set({ status: 'SUSPENDED' }).where(eq(users.id, locked.userId)),
    );
    await member(b.tenantId, await adminRole(b.tenantId, false, { hi: 'एडमिन' }));
    await member(trashed.tenantId, await adminRole(trashed.tenantId));
    await admin((tx) =>
      tx
        .update(institutes)
        .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
        .where(eq(institutes.id, trashed.tenantId)),
    );
    await member(other.tenantId, await adminRole(other.tenantId));

    const { response, notices } = await deleteReseller(reseller, platformToken);

    expect(response.errors).toBeUndefined();
    const [row] = await admin((tx) =>
      tx
        .select({ name: resellers.name, deletedAt: resellers.deletedAt })
        .from(resellers)
        .where(eq(resellers.id, reseller.resellerId)),
    );
    assert(row?.deletedAt);
    const common = {
      resellerId: reseller.resellerId,
      resellerName: row.name,
      deletedAt: row.deletedAt.toISOString(),
    };
    const byTenant = new Map(notices.map((notice) => [notice.tenantId, notice]));
    expect(notices).toHaveLength(2);
    expect(byTenant.get(a.tenantId)).toEqual({
      ...common,
      tenantId: a.tenantId,
      adminMembershipIds: admins.map((person) => person.membershipId),
    });
    expect(byTenant.get(b.tenantId)).toEqual({
      ...common,
      tenantId: b.tenantId,
      adminMembershipIds: [adminB.membershipId],
    });
  });

  it('emits nothing for a reseller without institutes', async () => {
    const { response, notices } = await deleteReseller(await suspendedReseller(), platformToken);

    expect(response.errors).toBeUndefined();
    expect(notices).toEqual([]);
  });

  it('emits nothing and moves nothing when the deletion is refused', async () => {
    const reseller = await suspendedReseller();
    const owned = await institute(reseller.resellerId);
    await member(owned.tenantId, await adminRole(owned.tenantId));
    await admin((tx) =>
      tx
        .update(resellers)
        .set({ suspendedAt: new Date(Date.now() - 29 * DAY_MS) })
        .where(eq(resellers.id, reseller.resellerId)),
    );
    const refused = [
      [platformToken, ErrorCode.GRACE_PERIOD_NOT_ELAPSED],
      [
        createInstituteToken({
          sub: owned.userId,
          tenantId: owned.tenantId,
          membershipId: owned.membershipId,
          roleId: owned.roleId,
        }),
        ErrorCode.FORBIDDEN,
      ],
    ] as const;
    for (const [token, code] of refused) {
      const { response, notices } = await deleteReseller(reseller, token);
      expect(response.errors?.[0]?.extensions?.code).toBe(code);
      expect(notices).toEqual([]);
    }
    const [row] = await admin((tx) =>
      tx
        .select({ resellerId: institutes.resellerId })
        .from(institutes)
        .where(inArray(institutes.id, [owned.tenantId])),
    );
    expect(row?.resellerId).toBe(reseller.resellerId);
  });
});
