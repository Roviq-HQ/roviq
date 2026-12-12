/**
 * Passkey sign-in finishes on the portal the person signs in to: the admin portal issues a
 * platform session, the reseller portal a reseller session, the institute portal an institute
 * one. A passkey whose account has no membership on that portal answers exactly like an
 * unknown passkey, and no session is issued.
 */
import {
  createHash,
  createSign,
  generateKeyPairSync,
  type KeyObject,
  randomUUID,
} from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { AuthScope } from '@roviq/common-types';
import {
  mkAdminCtx,
  platformMemberships,
  refreshTokens,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import { REDIS_CLIENT } from '@roviq/redis';
import {
  createInMemoryRedis,
  createIntegrationApp,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  signedInAs,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_IDS } from '../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../app/app.module.ts';
import { AuthEventService } from '../../auth/auth-event.service.ts';
import { AuthProviderRepository } from '../repositories/auth-provider.repository.ts';

const OPTIONS = `mutation { generatePasskeyAuthOptions { optionsJSON challengeId } }`;
const VERIFY = `mutation ($input: VerifyPasskeyAuthInput!) {
  verifyPasskeyAuth(input: $input) { accessToken refreshToken user { id scope } }
}`;

interface SignInAnswer {
  verifyPasskeyAuth: { accessToken: string | null; user: { id: string; scope: string } | null };
}

/** A software authenticator holding one ES256 passkey. */
class TestAuthenticator {
  readonly credentialId = Buffer.from(randomUUID()).toString('base64url');
  private readonly privateKey: KeyObject;
  readonly publicKeyCose: string;
  private counter = 0;

  constructor() {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: 'jwk' });
    if (!jwk.x || !jwk.y) throw new Error('EC key without coordinates');
    const cose = new Map<number, number | Uint8Array>([
      [1, 2], // kty: EC2
      [3, -7], // alg: ES256
      [-1, 1], // crv: P-256
      [-2, Buffer.from(jwk.x, 'base64url')],
      [-3, Buffer.from(jwk.y, 'base64url')],
    ]);
    this.publicKeyCose = Buffer.from(isoCBOR.encode(cose)).toString('base64url');
  }

  assert(challenge: string, rpId: string, origin: string) {
    this.counter += 1;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const authenticatorData = Buffer.concat([
      createHash('sha256').update(rpId).digest(),
      Buffer.from([0x05]), // user present + user verified
      counter,
    ]);
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }),
    );
    const signer = createSign('sha256');
    signer.update(
      Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJSON).digest()]),
    );
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        authenticatorData: authenticatorData.toString('base64url'),
        clientDataJSON: clientDataJSON.toString('base64url'),
        signature: signer.sign(this.privateKey).toString('base64url'),
      },
    };
  }
}

describe('passkey sign-in per portal', () => {
  let result: IntegrationAppResult;
  let rpId: string;
  let origin: string;
  let institute: TestInstitute;
  // A reseller's account that also holds a platform membership and no institute membership.
  let staff: TestReseller;
  let platformMembershipId: string;
  const keys = { institute: new TestAuthenticator(), staff: new TestAuthenticator() };

  async function register(userId: string, key: TestAuthenticator) {
    await result.app.get(AuthProviderRepository).create(signedInAs(userId), {
      provider: 'passkey',
      providerUserId: key.credentialId,
      providerData: {
        publicKey: key.publicKeyCose,
        counter: 0,
        transports: ['internal'],
        deviceType: 'singleDevice',
        backedUp: false,
        webauthnUserID: userId,
        name: 'Test passkey',
        registeredAt: new Date().toISOString(),
        lastUsedAt: null,
        aaguid: '00000000-0000-0000-0000-000000000000',
      },
    });
  }

  async function signIn(key: TestAuthenticator, portal: AuthScope) {
    const options = await gqlRequest<{
      generatePasskeyAuthOptions: { optionsJSON: { challenge: string }; challengeId: string };
    }>(result.httpServer, { query: OPTIONS });
    const { optionsJSON, challengeId } = options.data?.generatePasskeyAuthOptions ?? {};
    if (!optionsJSON || !challengeId) throw new Error('no passkey challenge');
    return gqlRequest<SignInAnswer>(result.httpServer, {
      query: VERIFY,
      variables: {
        input: { challengeId, portal, credential: key.assert(optionsJSON.challenge, rpId, origin) },
      },
    });
  }

  async function sessionsOf(userId: string) {
    const rows = await withAdmin(result.db, mkAdminCtx('test:passkey-sign-in'), (tx) =>
      tx
        .select({ scope: refreshTokens.membershipScope })
        .from(refreshTokens)
        .where(eq(refreshTokens.userId, userId)),
    );
    return rows.map((r) => r.scope).sort();
  }

  beforeAll(async () => {
    // The challenge is stored in Redis between the two mutations.
    result = await createIntegrationApp({
      modules: [AppModule],
      overrides: [{ provide: REDIS_CLIENT, useValue: createInMemoryRedis() }],
    });
    const config = result.app.get(ConfigService);
    rpId = config.getOrThrow<string>('WEBAUTHN_RP_ID');
    origin = config.getOrThrow<string>('ALLOWED_ORIGINS').split(',')[0].trim();
    institute = await createTestInstitute(result.db);
    staff = await createTestReseller(result.db);
    const [membership] = await withAdmin(result.db, mkAdminCtx('test:passkey-sign-in'), (tx) =>
      tx
        .insert(platformMemberships)
        .values({
          userId: staff.userId,
          roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
        })
        .returning({ id: platformMemberships.id }),
    );
    platformMembershipId = membership.id;
    await register(institute.userId, keys.institute);
    await register(staff.userId, keys.staff);
  });

  afterAll(async () => {
    if (platformMembershipId) {
      await withAdmin(result.db, mkAdminCtx('test:passkey-sign-in'), (tx) =>
        tx.delete(platformMemberships).where(eq(platformMemberships.id, platformMembershipId)),
      );
    }
    await result?.close();
  });

  it('the admin portal issues a platform session for a platform account', async () => {
    const res = await signIn(keys.staff, 'platform');

    expect(res.errors).toBeUndefined();
    expect(res.data?.verifyPasskeyAuth.accessToken).toEqual(expect.any(String));
    expect(res.data?.verifyPasskeyAuth.user).toEqual({ id: staff.userId, scope: 'platform' });
    expect(await sessionsOf(staff.userId)).toEqual(['platform']);
  });

  it('the reseller portal issues a reseller session for a reseller account', async () => {
    const before = await sessionsOf(staff.userId);
    const res = await signIn(keys.staff, 'reseller');

    expect(res.errors).toBeUndefined();
    expect(res.data?.verifyPasskeyAuth.user).toEqual({ id: staff.userId, scope: 'reseller' });
    expect(await sessionsOf(staff.userId)).toEqual([...before, 'reseller'].sort());
  });

  it('the institute portal issues an institute session for an institute account', async () => {
    const res = await signIn(keys.institute, 'institute');

    expect(res.errors).toBeUndefined();
    expect(res.data?.verifyPasskeyAuth.user).toEqual({
      id: institute.userId,
      scope: 'institute',
    });
    expect(await sessionsOf(institute.userId)).toEqual(['institute']);
  });

  it.each<[keyof typeof keys, AuthScope]>([
    ['staff', 'institute'],
    ['institute', 'platform'],
    ['institute', 'reseller'],
  ])('refuses the %s account on the %s portal like an unknown passkey', async (who, portal) => {
    const userId = who === 'staff' ? staff.userId : institute.userId;
    const before = await sessionsOf(userId);
    const emit = vi.spyOn(result.app.get(AuthEventService), 'emit');

    const refused = await signIn(keys[who], portal);
    const unknown = await signIn(new TestAuthenticator(), portal);

    expect(refused.data).toBeNull();
    expect(refused.errors?.[0]?.extensions?.code).toBe('PASSKEY_AUTHENTICATION_FAILED');
    expect(refused.errors?.[0]?.message).toBe(unknown.errors?.[0]?.message);
    expect(unknown.errors?.[0]?.extensions?.code).toBe('PASSKEY_AUTHENTICATION_FAILED');
    expect(await sessionsOf(userId)).toEqual(before);
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        userId,
        type: 'LOGIN_FAILED',
        portal,
        authMethod: 'passkey',
        failureReason: 'NO_PORTAL_ACCESS',
      }),
    );
    expect(emit).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'LOGIN_SUCCESS' }));
    emit.mockRestore();
  });

  it('refuses a portal name outside the three portals', async () => {
    const res = await request(result.httpServer)
      .post('/api/graphql')
      .send({
        query: VERIFY,
        variables: {
          input: { challengeId: randomUUID(), portal: 'everywhere', credential: { id: 'x' } },
        },
      });

    expect(res.status).toBe(400);
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
  });
});
