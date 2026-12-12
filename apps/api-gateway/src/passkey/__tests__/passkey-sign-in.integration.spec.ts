/**
 * Passkey sign-in finishes on the portal of the page the passkey was used on: the admin portal
 * issues a platform session, the reseller portal a reseller session, the institute portal an
 * institute one. A passkey whose account has no membership there, or a ceremony run on another
 * portal's page, answers exactly like an unknown passkey, and no session is issued. A passkey is
 * stored only from a page of the signed-in session's own portal.
 */
import {
  createHash,
  createSign,
  generateKeyPairSync,
  type KeyObject,
  randomUUID,
} from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { type AuthScope, authScopeOfOrigin, portalHostsFromEnv } from '@roviq/common-types';
import {
  authProviders,
  mkAdminCtx,
  platformMemberships,
  refreshTokens,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import { REDIS_CLIENT } from '@roviq/redis';
import {
  createInMemoryRedis,
  createInstituteToken,
  createIntegrationApp,
  createPlatformToken,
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
import type { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_IDS } from '../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../app/app.module.ts';
import { AuthEventService } from '../../auth/auth-event.service.ts';
import { REDIS_KEYS } from '../../auth/redis-keys.ts';
import { AuthProviderRepository } from '../repositories/auth-provider.repository.ts';

const OPTIONS = `mutation { generatePasskeyAuthOptions { optionsJSON challengeId } }`;
const VERIFY = `mutation ($input: VerifyPasskeyAuthInput!) {
  verifyPasskeyAuth(input: $input) { accessToken refreshToken user { id scope } }
}`;
const REGISTER = `mutation ($input: VerifyPasskeyRegistrationInput!) {
  verifyPasskeyRegistration(input: $input) { id }
}`;

interface SignInAnswer {
  verifyPasskeyAuth: { accessToken: string | null; user: { id: string; scope: string } | null };
}

const b64url = (bytes: Uint8Array | Buffer) => Buffer.from(bytes).toString('base64url');
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest();

/** A software authenticator holding one ES256 passkey. */
class TestAuthenticator {
  readonly credentialId = b64url(Buffer.from(randomUUID()));
  private readonly privateKey: KeyObject;
  private readonly cose: Uint8Array;
  readonly publicKeyCose: string;
  private counter = 0;

  constructor() {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: 'jwk' });
    if (!jwk.x || !jwk.y) throw new Error('EC key without coordinates');
    this.cose = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, Buffer.from(jwk.x, 'base64url')],
        [-3, Buffer.from(jwk.y, 'base64url')],
      ]),
    );
    this.publicKeyCose = b64url(this.cose);
  }

  private counterBytes() {
    this.counter += 1;
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(this.counter);
    return bytes;
  }

  assert(challenge: string, rpId: string, origin: string) {
    const authenticatorData = Buffer.concat([
      sha256(rpId),
      Buffer.from([0x05]), // user present + user verified
      this.counterBytes(),
    ]);
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }),
    );
    const signer = createSign('sha256');
    signer.update(Buffer.concat([authenticatorData, sha256(clientDataJSON)]));
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        authenticatorData: b64url(authenticatorData),
        clientDataJSON: b64url(clientDataJSON),
        signature: b64url(signer.sign(this.privateKey)),
      },
    };
  }

  /** A registration answer with attestation `none`. */
  attest(challenge: string, rpId: string, origin: string) {
    const id = Buffer.from(this.credentialId, 'base64url');
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(id.length);
    const authData = Buffer.concat([
      sha256(rpId),
      Buffer.from([0x45]), // user present + user verified + attested credential data
      this.counterBytes(),
      Buffer.alloc(16), // AAGUID
      idLength,
      id,
      Buffer.from(this.cose),
    ]);
    const attestationObject = isoCBOR.encode(
      new Map<string, string | Map<string, string> | Uint8Array>([
        ['fmt', 'none'],
        ['attStmt', new Map<string, string>()],
        ['authData', authData],
      ]),
    );
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: 'webauthn.create', challenge, origin, crossOrigin: false }),
    );
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        attestationObject: b64url(attestationObject),
        clientDataJSON: b64url(clientDataJSON),
        transports: ['internal'],
      },
    };
  }
}

describe('passkey sign-in per portal', () => {
  let result: IntegrationAppResult;
  const redis: Redis = createInMemoryRedis();
  let rpId: string;
  let originOf: Record<AuthScope, string>;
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

  /** Runs the ceremony on the page of `pageOf` and asks to sign in to `portal`. */
  async function signIn(key: TestAuthenticator, portal: AuthScope, pageOf: AuthScope = portal) {
    const options = await gqlRequest<{
      generatePasskeyAuthOptions: { optionsJSON: { challenge: string }; challengeId: string };
    }>(result.httpServer, { query: OPTIONS });
    const { optionsJSON, challengeId } = options.data?.generatePasskeyAuthOptions ?? {};
    if (!optionsJSON || !challengeId) throw new Error('no passkey challenge');
    return gqlRequest<SignInAnswer>(result.httpServer, {
      query: VERIFY,
      variables: {
        input: {
          challengeId,
          portal,
          credential: key.assert(optionsJSON.challenge, rpId, originOf[pageOf]),
        },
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

  async function passkeysOf(userId: string) {
    const rows = await withAdmin(result.db, mkAdminCtx('test:passkey-sign-in'), (tx) =>
      tx
        .select({ credentialId: authProviders.providerUserId })
        .from(authProviders)
        .where(eq(authProviders.userId, userId)),
    );
    return rows.map((r) => r.credentialId).sort();
  }

  beforeAll(async () => {
    // The challenge is stored in Redis between the two mutations.
    result = await createIntegrationApp({
      modules: [AppModule],
      overrides: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const config = result.app.get(ConfigService);
    rpId = config.getOrThrow<string>('WEBAUTHN_RP_ID');
    const hosts = portalHostsFromEnv({
      ADMIN_PORTAL_HOSTS: config.get<string>('ADMIN_PORTAL_HOSTS'),
      RESELLER_PORTAL_HOSTS: config.get<string>('RESELLER_PORTAL_HOSTS'),
    });
    const origins = config
      .getOrThrow<string>('ALLOWED_ORIGINS')
      .split(',')
      .map((o) => o.trim());
    const pick = (scope: AuthScope) => {
      const origin = origins.find((o) => authScopeOfOrigin(o, hosts) === scope);
      if (!origin) throw new Error(`ALLOWED_ORIGINS has no ${scope} portal origin`);
      return origin;
    };
    originOf = {
      platform: pick('platform'),
      reseller: pick('reseller'),
      institute: pick('institute'),
    };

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

  it.each<[AuthScope, AuthScope]>([
    ['institute', 'platform'],
    ['institute', 'reseller'],
    ['platform', 'reseller'],
    ['reseller', 'platform'],
  ])('a ceremony on the %s page cannot sign in to the %s portal', async (page, portal) => {
    const before = await sessionsOf(staff.userId);
    const emit = vi.spyOn(result.app.get(AuthEventService), 'emit');

    const refused = await signIn(keys.staff, portal, page);
    const unknown = await signIn(new TestAuthenticator(), portal, page);

    expect(refused.data).toBeNull();
    expect(refused.errors?.[0]?.extensions).toEqual(unknown.errors?.[0]?.extensions);
    expect(refused.errors?.[0]?.message).toBe(unknown.errors?.[0]?.message);
    expect(refused.errors?.[0]?.extensions?.code).toBe('PASSKEY_AUTHENTICATION_FAILED');
    expect(await sessionsOf(staff.userId)).toEqual(before);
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

  describe('registration', () => {
    const tokens = {
      institute: () =>
        createInstituteToken({
          sub: institute.userId,
          tenantId: institute.tenantId,
          membershipId: institute.membershipId,
          roleId: institute.roleId,
        }),
      platform: () =>
        createPlatformToken({
          sub: staff.userId,
          membershipId: platformMembershipId,
          roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
        }),
    };
    const userOf = (scope: 'institute' | 'platform') =>
      scope === 'institute' ? institute.userId : staff.userId;

    async function registerOn(scope: 'institute' | 'platform', page: AuthScope) {
      const key = new TestAuthenticator();
      const challenge = b64url(Buffer.from(randomUUID()));
      await redis.set(`${REDIS_KEYS.WEBAUTHN_REGISTRATION}${userOf(scope)}`, challenge, 'EX', 300);
      const res = await gqlRequest<{ verifyPasskeyRegistration: { id: string } }>(
        result.httpServer,
        {
          query: REGISTER,
          token: tokens[scope](),
          variables: {
            input: { credential: key.attest(challenge, rpId, originOf[page]), name: 'Test' },
          },
        },
      );
      return { res, key };
    }

    it.each<['institute' | 'platform']>([['institute'], ['platform']])(
      'stores a passkey made on the %s portal page',
      async (scope) => {
        const page = scope;
        const { res, key } = await registerOn(scope, page);

        expect(res.errors).toBeUndefined();
        expect(await passkeysOf(userOf(scope))).toContain(key.credentialId);
      },
    );

    it.each<['institute' | 'platform', AuthScope]>([
      ['institute', 'platform'],
      ['institute', 'reseller'],
      ['platform', 'institute'],
    ])('refuses a %s session a passkey made on the %s page', async (scope, page) => {
      const before = await passkeysOf(userOf(scope));

      const { res } = await registerOn(scope, page);

      expect(res.errors?.[0]?.extensions?.code).toBe('PASSKEY_VERIFICATION_FAILED');
      expect(await passkeysOf(userOf(scope))).toEqual(before);
    });
  });
});
