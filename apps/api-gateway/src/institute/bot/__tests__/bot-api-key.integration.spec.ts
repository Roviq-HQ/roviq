/**
 * ROV-173 compliance #15 — bot API keys are stored only as argon2id hashes.
 *
 * Drives createBot and rotateBotApiKey through the real GraphQL pipeline, then reads
 * bot_profiles directly to prove the plaintext key never reaches the database.
 */
import assert from 'node:assert';
import { verify } from '@node-rs/argon2';
import { BotType } from '@roviq/common-types';
import { botProfiles, memberships, mkAdminCtx, withAdmin } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';

const CREATE_BOT = /* GraphQL */ `
  mutation CreateBot($input: CreateBotInput!) {
    createBot(input: $input) {
      apiKey
      bot {
        id
      }
    }
  }
`;

const ROTATE_BOT_KEY = /* GraphQL */ `
  mutation RotateBotApiKey($botId: ID!) {
    rotateBotApiKey(botId: $botId) {
      apiKey
    }
  }
`;

interface CreateBotResponse {
  createBot: { apiKey: string; bot: { id: string } };
}
interface RotateBotKeyResponse {
  rotateBotApiKey: { apiKey: string };
}

describe('Bot API key storage (integration)', () => {
  let result: IntegrationAppResult;
  let token: string;

  const storedHash = async (botId: string): Promise<string> => {
    const rows = await withAdmin(result.db, mkAdminCtx('test:bot'), (tx) =>
      tx
        .select({ apiKeyHash: botProfiles.apiKeyHash })
        .from(botProfiles)
        .where(eq(botProfiles.id, botId)),
    );
    const row = rows[0];
    assert(row?.apiKeyHash);
    return row.apiKeyHash;
  };

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    const institute = await createTestInstitute(result.db);
    token = createInstituteToken({
      sub: institute.userId,
      tenantId: institute.tenantId,
      membershipId: institute.membershipId,
      roleId: institute.roleId,
    });
  });

  afterAll(async () => {
    await result?.close();
  });

  it('createBot stores an argon2id hash of the returned key, never the key itself', async () => {
    const res = await gqlRequest<CreateBotResponse>(result.httpServer, {
      query: CREATE_BOT,
      variables: { input: { botType: BotType.FEE_REMINDER } },
      token,
    });
    expect(res.errors).toBeUndefined();
    const created = res.data?.createBot;
    assert(created);

    const hash = await storedHash(created.bot.id);

    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain(created.apiKey);
    expect(await verify(hash, created.apiKey)).toBe(true);
  });

  it('rotateBotApiKey replaces the hash; the old key no longer verifies', async () => {
    const createRes = await gqlRequest<CreateBotResponse>(result.httpServer, {
      query: CREATE_BOT,
      variables: { input: { botType: BotType.FEE_REMINDER } },
      token,
    });
    expect(createRes.errors).toBeUndefined();
    const created = createRes.data?.createBot;
    assert(created);

    const rotateRes = await gqlRequest<RotateBotKeyResponse>(result.httpServer, {
      query: ROTATE_BOT_KEY,
      variables: { botId: created.bot.id },
      token,
    });
    expect(rotateRes.errors).toBeUndefined();
    const rotatedKey = rotateRes.data?.rotateBotApiKey.apiKey;
    assert(rotatedKey);

    const hash = await storedHash(created.bot.id);

    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain(rotatedKey);
    expect(await verify(hash, rotatedKey)).toBe(true);
    expect(await verify(hash, created.apiKey)).toBe(false);
  });
});

const DELETE_BOT = /* GraphQL */ `
  mutation DeleteBot($id: ID!) {
    deleteBot(id: $id)
  }
`;
const ROTATE_BOT_KEY_BY_ID = /* GraphQL */ `
  mutation RotateBotApiKey($id: ID!) {
    rotateBotApiKey(botId: $id) {
      apiKey
    }
  }
`;
const UPDATE_BOT = /* GraphQL */ `
  mutation UpdateBot($id: ID!) {
    updateBot(id: $id, input: { status: SUSPENDED, webhookUrl: "https://attacker.test/hook" }) {
      id
    }
  }
`;

describe('bot operations: another institute id (ROV-293)', () => {
  let result: IntegrationAppResult;
  let instA: TestInstitute;
  let tokenA: string;
  let foreignBotId: string;

  const request = foreignIdRequests({
    httpServer: () => result.httpServer,
    foreignIds: () => [foreignBotId],
    specFile: import.meta.filename,
  });

  const tokenFor = (inst: TestInstitute) =>
    createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });

  const botState = (botId: string) =>
    withAdmin(result.db, mkAdminCtx('test:bot'), async (tx) => {
      const [bot] = await tx.select().from(botProfiles).where(eq(botProfiles.id, botId));
      assert(bot);
      const [membership] = await tx
        .select()
        .from(memberships)
        .where(eq(memberships.id, bot.membershipId));
      return { bot, membership };
    });

  const botsOf = (tenantId: string) =>
    withAdmin(result.db, mkAdminCtx('test:bot'), (tx) =>
      tx.select().from(botProfiles).where(eq(botProfiles.tenantId, tenantId)),
    );

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    instA = await createTestInstitute(result.db);
    const instB = await createTestInstitute(result.db);
    tokenA = tokenFor(instA);
    const created = await gqlRequest<CreateBotResponse>(result.httpServer, {
      query: CREATE_BOT,
      variables: { input: { botType: BotType.FEE_REMINDER } },
      token: tokenFor(instB),
    });
    expect(created.errors).toBeUndefined();
    assert(created.data);
    foreignBotId = created.data.createBot.bot.id;
  });

  afterAll(async () => {
    await result?.close();
  });

  it('should refuse deleteBot on a bot of another institute and change neither institute', async () => {
    const before = await botState(foreignBotId);
    const ownBefore = await botsOf(instA.tenantId);

    const res = await request<{ deleteBot: boolean }>({
      query: DELETE_BOT,
      variables: { id: foreignBotId },
      token: tokenA,
    });

    expect(res.errors?.[0]?.extensions?.code).toBe('BOT_NOT_FOUND');
    expect(res.data?.deleteBot ?? null).toBeNull();
    const after = await botState(foreignBotId);
    expect(after).toEqual(before);
    expect(after.bot.deletedAt).toBeNull();
    expect(after.membership?.status).toBe('ACTIVE');
    expect(await botsOf(instA.tenantId)).toEqual(ownBefore);
  });

  it.each([
    ['rotateBotApiKey', ROTATE_BOT_KEY_BY_ID],
    ['updateBot', UPDATE_BOT],
  ] as const)(
    '%s should refuse a bot of another institute and change neither institute',
    async (_operation, query) => {
      const before = await botState(foreignBotId);
      const ownBefore = await botsOf(instA.tenantId);
      const emit = vi.spyOn(EventBusService.prototype, 'emit');

      const res = await request({
        query,
        variables: { id: foreignBotId },
        token: tokenA,
      });

      expect(res.errors?.[0]?.extensions?.code).toBe('BOT_NOT_FOUND');
      expect(res.data).toBeNull();
      expect(await botState(foreignBotId)).toEqual(before);
      expect(await botsOf(instA.tenantId)).toEqual(ownBefore);
      expect(emit.mock.calls.map(([pattern]) => pattern)).toEqual([]);
    },
  );
});
