/**
 * ROV-190: the reseller's live institute events. Each one reaches the reseller of the institute
 * only, and a subscription to the setup of another reseller's institute is refused.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { GraphQLSchemaHost } from '@nestjs/graphql';
import type { AbilityRule, AuthUser } from '@roviq/common-types';
import {
  type DrizzleDB,
  institutes,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import { pubSub } from '@roviq/pubsub';
import {
  createIntegrationApp,
  createTestInstitute,
  createTestReseller,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import type { ExecutionResult } from 'graphql';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../../app/app.module.ts';
import { ResellerInstituteService } from '../reseller-institute.service.ts';

// The copy of graphql the gateway's schema was built with; an import here gets another one.
const { parse, subscribe }: typeof import('graphql') = createRequire(import.meta.url)('graphql');

const ORIGIN = 'test:reseller-institute-subscriptions';

const CREATED = 'subscription { resellerInstituteCreated { id status } }';
const STATUS_CHANGED = 'subscription { resellerInstituteStatusChanged { id status } }';
const PROGRESS = /* GraphQL */ `
  subscription ($instituteId: ID!) {
    resellerInstituteSetupProgress(instituteId: $instituteId) {
      instituteId
      step
      status
      completedSteps
      totalSteps
    }
  }
`;

type Feed = AsyncGenerator<ExecutionResult, void, void>;

describe('reseller institute subscriptions (integration)', () => {
  let app: IntegrationAppResult;
  let own: TestReseller;
  let other: TestReseller;
  let institute: TestInstitute;
  let foreign: TestInstitute;

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), fn);

  const userOf = (reseller: TestReseller, roleId = reseller.roleId): AuthUser => ({
    _scope: 'reseller',
    userId: reseller.userId,
    scope: 'reseller',
    resellerId: reseller.resellerId,
    membershipId: reseller.membershipId,
    roleId,
    type: 'access',
  });

  const open = async (
    query: string,
    variableValues: Record<string, unknown> = {},
    user: AuthUser | null = userOf(own),
  ) =>
    subscribe({
      schema: app.app.get(GraphQLSchemaHost).schema,
      document: parse(query),
      variableValues,
      contextValue: { req: { ...(user && { user }), headers: {} } },
    });

  const feed = async (...args: Parameters<typeof open>): Promise<Feed> => {
    const result = await open(...args);
    assert(Symbol.asyncIterator in result, JSON.stringify(result));
    return result;
  };

  /** A refused subscription answers with the error instead of a feed, or on its first turn. */
  const refusal = async (...args: Parameters<typeof open>): Promise<unknown> => {
    const result = await open(...args);
    if (!(Symbol.asyncIterator in result)) return result.errors?.[0];
    return result.next().then(
      () => null,
      (error: unknown) => error,
    );
  };
  const withCode = (code: string) => ({ extensions: { code } });

  /** What the feed delivers of these events, in order. */
  const received = async (events: Feed, publish: () => Promise<unknown>, count: number) => {
    const next = Array.from({ length: count }, () => events.next());
    await publish();
    const values = await Promise.all(next);
    await events.return();
    return values.map(({ value }) => {
      expect(value?.errors).toBeUndefined();
      return Object.values(value?.data ?? {})[0];
    });
  };

  const record = (tenant: TestInstitute, reseller: TestReseller) => ({
    id: tenant.tenantId,
    resellerId: reseller.resellerId,
    status: 'PENDING',
  });

  const progress = (instituteId: string, completedSteps: number) =>
    pubSub.publish('INSTITUTE.setup_progress', {
      instituteSetupProgress: {
        instituteId,
        step: 'identity',
        status: 'completed',
        message: 'Admin access configured',
        completedSteps,
        totalSteps: 5,
      },
    });

  const setReseller = (tenant: TestInstitute, reseller: TestReseller) =>
    asAdmin((tx) =>
      tx
        .update(institutes)
        .set({ resellerId: reseller.resellerId })
        .where(eq(institutes.id, tenant.tenantId)),
    );

  const roleWith = async (abilities: AbilityRule[]) => {
    const [role] = await asAdmin((tx) =>
      tx
        .insert(roles)
        .values({
          name: { en: `Live ${randomUUID()}` },
          scope: 'reseller',
          resellerId: own.resellerId,
          abilities,
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
        })
        .returning({ id: roles.id }),
    );
    assert(role);
    return role.id;
  };

  beforeAll(async () => {
    app = await createIntegrationApp({ modules: [AppModule] });
    own = await createTestReseller(app.db);
    other = await createTestReseller(app.db);
    institute = await createTestInstitute(app.db, { resellerId: own.resellerId });
    foreign = await createTestInstitute(app.db, { resellerId: other.resellerId });
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each([
    ['resellerInstituteCreated', CREATED, 'INSTITUTE.created', 'instituteCreated'],
    [
      'resellerInstituteStatusChanged',
      STATUS_CHANGED,
      'INSTITUTE.status_changed',
      'instituteStatusChanged',
    ],
  ])('%s passes only events of its own institutes', async (_name, query, topic, key) => {
    const events = await received(
      await feed(query),
      async () => {
        await pubSub.publish(topic, { [key]: record(foreign, other) });
        await pubSub.publish(topic, { [key]: { ...record(foreign, other), resellerId: null } });
        await pubSub.publish(topic, { [key]: record(institute, own) });
      },
      1,
    );

    expect(events).toEqual([{ id: institute.tenantId, status: 'PENDING' }]);
  });

  describe('resellerInstituteSetupProgress', () => {
    it('passes the steps of the named institute and of no other', async () => {
      const sibling = await createTestInstitute(app.db, { resellerId: own.resellerId });
      const events = await received(
        await feed(PROGRESS, { instituteId: institute.tenantId }),
        async () => {
          await progress(foreign.tenantId, 1);
          await progress(sibling.tenantId, 2);
          await progress(institute.tenantId, 3);
        },
        1,
      );

      expect(events).toEqual([
        {
          instituteId: institute.tenantId,
          step: 'identity',
          status: 'COMPLETED',
          completedSteps: 3,
          totalSteps: 5,
        },
      ]);
    });

    it.each([
      ['an institute of another reseller', () => foreign.tenantId],
      ['an institute that does not exist', () => randomUUID()],
      ['something that is no id', () => 'not-an-id'],
    ])('is refused for %s', async (_name, instituteId) => {
      expect(await refusal(PROGRESS, { instituteId: instituteId() })).toMatchObject(
        withCode('INSTITUTE_NOT_FOUND'),
      );
    });

    it('falls silent when the institute moves to another reseller', async () => {
      const moving = await createTestInstitute(app.db, { resellerId: own.resellerId });
      const events = await feed(PROGRESS, { instituteId: moving.tenantId });
      const pending = events.next();

      const ownership = vi.spyOn(app.app.get(ResellerInstituteService), 'isOwn');
      await setReseller(moving, other);
      await progress(moving.tenantId, 1);
      await vi.waitFor(() => expect(ownership).toHaveResolvedWith(false));
      await setReseller(moving, own);
      await progress(moving.tenantId, 2);

      expect((await pending).value?.data?.resellerInstituteSetupProgress).toMatchObject({
        completedSteps: 2,
      });
      await events.return();
    });
  });

  it.each([
    ['resellerInstituteCreated', CREATED],
    ['resellerInstituteStatusChanged', STATUS_CHANGED],
    ['resellerInstituteSetupProgress', PROGRESS],
  ])('%s needs a signed-in caller', async (_name, query) => {
    const refused = await refusal(query, { instituteId: institute.tenantId }, null);

    expect(refused).toMatchObject(withCode('UNAUTHENTICATED'));
  });

  it.each([
    ['resellerInstituteCreated', CREATED, {}],
    ['resellerInstituteStatusChanged', STATUS_CHANGED, {}],
    ['resellerInstituteSetupProgress', PROGRESS, { instituteId: () => institute.tenantId }],
  ])('%s needs read Institute', async (_name, query, variables) => {
    const user = userOf(own, await roleWith([{ action: 'read', subject: 'Reseller' }]));
    const values = Object.fromEntries(
      Object.entries(variables).map(([name, value]) => [name, value()]),
    );

    expect(await refusal(query, values, user)).toMatchObject(withCode('FORBIDDEN'));
  });
});
