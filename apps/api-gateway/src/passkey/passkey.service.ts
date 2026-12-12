import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type AuthFailureReason,
  type AuthScope,
  assertOwnSession,
  authScopeOfOrigin,
  BusinessException,
  ErrorCode,
  type PortalHosts,
  portalHostsFromEnv,
  type SignedInUser,
} from '@roviq/common-types';
import { REDIS_CLIENT } from '@roviq/redis';
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  PublicKeyCredentialCreationOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { Redis } from 'ioredis';
import { AuthService } from '../auth/auth.service.ts';
import { AuthEventService } from '../auth/auth-event.service.ts';
import type { InstituteLoginResult } from '../auth/dto/auth-payload.ts';
import type { RequestMeta } from '../auth/gql-context.ts';
import { REDIS_KEYS } from '../auth/redis-keys.ts';
import { UserRepository } from '../auth/repositories/user.repository.ts';
import type { PasskeyAuthOptions, PasskeyInfo } from './dto/passkey-info.model.ts';
import type { PasskeyProviderData } from './dto/passkey-provider-data.ts';
import { AuthProviderRepository } from './repositories/auth-provider.repository.ts';

const CHALLENGE_TTL = 300; // 5 minutes

function toProviderData(json: unknown): PasskeyProviderData {
  return json as PasskeyProviderData;
}

@Injectable()
export class PasskeyService {
  private readonly logger = new Logger(PasskeyService.name);
  private readonly rpId: string;
  private readonly rpName: string;
  private readonly origins: string[];
  private readonly portalHosts: PortalHosts;

  constructor(
    private readonly config: ConfigService,
    private readonly authService: AuthService,
    private readonly authEventService: AuthEventService,
    private readonly authProviderRepo: AuthProviderRepository,
    private readonly userRepo: UserRepository,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {
    this.rpId = this.config.getOrThrow<string>('WEBAUTHN_RP_ID');
    this.rpName = this.config.getOrThrow<string>('WEBAUTHN_RP_NAME');
    this.origins = this.config
      .getOrThrow<string>('ALLOWED_ORIGINS')
      .split(',')
      .map((o) => o.trim());
    this.portalHosts = portalHostsFromEnv({
      ADMIN_PORTAL_HOSTS: this.config.get<string>('ADMIN_PORTAL_HOSTS'),
      RESELLER_PORTAL_HOSTS: this.config.get<string>('RESELLER_PORTAL_HOSTS'),
    });
  }

  async generateRegistrationOptions(
    user: SignedInUser,
    password: string,
  ): Promise<PublicKeyCredentialCreationOptionsJSON> {
    const userId = user.userId;
    const valid = await this.authService.verifyPassword(user, password);
    if (!valid) {
      throw new BusinessException(ErrorCode.CURRENT_PASSWORD_INCORRECT, 'Invalid password');
    }

    const existingPasskeys = await this.authProviderRepo.findPasskeysByUserId(user);

    const account = await this.userRepo.findOwn(user);
    if (!account) {
      throw new BusinessException(ErrorCode.ACCOUNT_INACTIVE, 'User not found');
    }

    const options = await generateRegistrationOptions({
      rpName: this.rpName,
      rpID: this.rpId,
      userName: account.username,
      userDisplayName: account.username,
      attestationType: 'none',
      excludeCredentials: existingPasskeys
        .filter((p) => p.providerUserId !== null)
        .map((p) => {
          const pd = toProviderData(p.providerData);
          return {
            id: p.providerUserId as string,
            transports: pd.transports as AuthenticatorTransport[],
          };
        }),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    await this.redis.set(
      `${REDIS_KEYS.WEBAUTHN_REGISTRATION}${userId}`,
      options.challenge,
      'EX',
      CHALLENGE_TTL,
    );

    return options;
  }

  async verifyRegistration(
    user: SignedInUser,
    credential: RegistrationResponseJSON,
    name?: string,
  ): Promise<PasskeyInfo> {
    assertOwnSession(user);
    const userId = user.userId;
    const challenge = await this.redis.get(`${REDIS_KEYS.WEBAUTHN_REGISTRATION}${userId}`);
    if (!challenge) {
      throw new BusinessException(
        ErrorCode.PASSKEY_CHALLENGE_EXPIRED,
        'Challenge expired or not found',
      );
    }
    await this.redis.del(`${REDIS_KEYS.WEBAUTHN_REGISTRATION}${userId}`);

    // simplewebauthn rejects (rather than returning verified=false) on a
    // challenge/origin/RP mismatch — a client fault, not a server error.
    const verification = await verifyRegistrationResponse({
      response: credential,
      expectedChallenge: challenge,
      expectedOrigin: this.origins,
      expectedRPID: this.rpId,
    }).catch((error: unknown) => {
      this.logger.warn({ err: error, userId }, 'Passkey registration verification rejected');
      return null;
    });

    if (!verification?.verified || !verification.registrationInfo) {
      throw new BusinessException(ErrorCode.PASSKEY_VERIFICATION_FAILED, 'Verification failed');
    }
    // The ceremony must have run on the portal of the session that asks to store it.
    if (authScopeOfOrigin(verification.registrationInfo.origin, this.portalHosts) !== user.scope) {
      this.logger.warn({ userId }, 'Passkey registration ran on another portal');
      throw new BusinessException(ErrorCode.PASSKEY_VERIFICATION_FAILED, 'Verification failed');
    }

    const {
      credential: cred,
      credentialDeviceType,
      credentialBackedUp,
      aaguid,
    } = verification.registrationInfo;

    const now = new Date().toISOString();
    const providerData: PasskeyProviderData = {
      publicKey: Buffer.from(cred.publicKey).toString('base64url'),
      counter: cred.counter,
      transports: (cred.transports ?? []) as string[],
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
      webauthnUserID: userId,
      name: name?.trim() || `Passkey ${new Date().toISOString().slice(0, 10)}`,
      registeredAt: now,
      lastUsedAt: null,
      aaguid: aaguid ?? '00000000-0000-0000-0000-000000000000',
    };

    const record = await this.authProviderRepo.create(user, {
      provider: 'passkey',
      providerUserId: cred.id,
      providerData,
    });

    this.authEventService
      .emit({
        userId,
        type: 'PASSKEY_REGISTER',
        authMethod: 'passkey',
        metadata: {
          passkey_id: record.id,
          device_type: providerData.deviceType,
          backed_up: providerData.backedUp,
          aaguid: providerData.aaguid,
        },
      })
      .catch(() => {});

    return {
      id: record.id,
      name: providerData.name,
      deviceType: providerData.deviceType,
      backedUp: providerData.backedUp,
      registeredAt: new Date(providerData.registeredAt),
    } as PasskeyInfo;
  }

  async generateAuthOptions(username?: string): Promise<PasskeyAuthOptions> {
    let allowCredentials: { id: string; transports: AuthenticatorTransport[] }[] | undefined;

    if (username) {
      const passkeys = await this.authProviderRepo.findByActiveUsername(username);

      if (passkeys.length === 0) {
        throw new BusinessException(ErrorCode.PASSKEY_AUTHENTICATION_FAILED, 'Invalid credentials');
      }

      allowCredentials = passkeys
        .filter((p) => p.providerUserId !== null)
        .map((p) => {
          const pd = toProviderData(p.providerData);
          return {
            id: p.providerUserId as string,
            transports: pd.transports as AuthenticatorTransport[],
          };
        });
    }

    const options = await generateAuthenticationOptions({
      rpID: this.rpId,
      allowCredentials,
      userVerification: 'preferred',
    });

    const challengeId = randomUUID();
    await this.redis.set(
      `${REDIS_KEYS.WEBAUTHN_AUTH}${challengeId}`,
      JSON.stringify({ challenge: options.challenge }),
      'EX',
      CHALLENGE_TTL,
    );

    return {
      optionsJSON: options,
      challengeId,
    } as PasskeyAuthOptions;
  }

  async verifyAuth(
    challengeId: string,
    credential: AuthenticationResponseJSON,
    portal: AuthScope,
    meta: RequestMeta,
  ): Promise<InstituteLoginResult> {
    const stored = await this.redis.get(`${REDIS_KEYS.WEBAUTHN_AUTH}${challengeId}`);
    if (!stored) {
      throw new BusinessException(
        ErrorCode.PASSKEY_CHALLENGE_EXPIRED,
        'Challenge expired or not found',
      );
    }
    await this.redis.del(`${REDIS_KEYS.WEBAUTHN_AUTH}${challengeId}`);

    const { challenge } = JSON.parse(stored) as { challenge: string };

    const passkey = await this.authProviderRepo.findByCredentialId(credential.id);

    if (!passkey) {
      this.emitLoginFailed(undefined, portal, 'PASSKEY_UNKNOWN', meta);
      throw new BusinessException(ErrorCode.PASSKEY_AUTHENTICATION_FAILED, 'Invalid credentials');
    }

    const data = toProviderData(passkey.providerData);
    const publicKeyBytes = Buffer.from(data.publicKey, 'base64url');

    const verification = await verifyAuthenticationResponse({
      response: credential,
      expectedChallenge: challenge,
      expectedOrigin: this.origins,
      expectedRPID: this.rpId,
      credential: {
        id: passkey.providerUserId as string,
        publicKey: new Uint8Array(publicKeyBytes),
        counter: data.counter,
        transports: data.transports as AuthenticatorTransport[],
      },
    }).catch((error: unknown) => {
      this.logger.warn(
        { err: error, passkeyId: passkey.id },
        'Passkey sign-in verification rejected',
      );
      return null;
    });

    if (!verification?.verified) {
      this.emitLoginFailed(passkey.userId, portal, 'PASSKEY_VERIFICATION_FAILED', meta);
      throw new BusinessException(ErrorCode.PASSKEY_AUTHENTICATION_FAILED, 'Invalid credentials');
    }
    // The portal signed in to is the one of the page the passkey was used on.
    if (authScopeOfOrigin(verification.authenticationInfo.origin, this.portalHosts) !== portal) {
      this.emitLoginFailed(passkey.userId, portal, 'PASSKEY_VERIFICATION_FAILED', meta);
      throw new BusinessException(ErrorCode.PASSKEY_AUTHENTICATION_FAILED, 'Invalid credentials');
    }

    // Update counter and lastUsedAt
    await this.authProviderRepo.updateProviderData(passkey.id, {
      ...data,
      counter: verification.authenticationInfo.newCounter,
      lastUsedAt: new Date().toISOString(),
    });

    switch (portal) {
      case 'platform':
        return this.authService.platformLoginByUserId(passkey.userId, 'passkey', meta);
      case 'reseller':
        return this.authService.resellerLoginByUserId(passkey.userId, 'passkey', meta);
      case 'institute':
        return this.authService.instituteLoginByUserId(passkey.userId, 'passkey', meta);
    }
  }

  private emitLoginFailed(
    userId: string | undefined,
    portal: AuthScope,
    failureReason: AuthFailureReason,
    meta: RequestMeta,
  ): void {
    this.authEventService
      .emit({
        userId,
        type: 'LOGIN_FAILED',
        portal,
        authMethod: 'passkey',
        failureReason,
        ip: meta.ip,
        userAgent: meta.userAgent,
      })
      .catch(() => {});
  }

  async myPasskeys(user: SignedInUser): Promise<PasskeyInfo[]> {
    const passkeys = await this.authProviderRepo.findPasskeysByUserId(user);

    return passkeys.map((p) => {
      const data = toProviderData(p.providerData);
      return {
        id: p.id,
        name: data.name,
        deviceType: data.deviceType,
        backedUp: data.backedUp,
        registeredAt: new Date(data.registeredAt),
        lastUsedAt: data.lastUsedAt ? new Date(data.lastUsedAt) : undefined,
      } as PasskeyInfo;
    });
  }

  async removePasskey(user: SignedInUser, passkeyId: string): Promise<boolean> {
    const account = await this.userRepo.findOwn(user);
    const hasPassword = !!account?.passwordHash;

    const otherPasskeys = await this.authProviderRepo.countOtherPasskeys(user, passkeyId);

    if (!hasPassword && otherPasskeys === 0) {
      throw new BusinessException(
        ErrorCode.PASSKEY_LAST_AUTH_METHOD,
        'Cannot remove your only authentication method',
      );
    }

    const deletedCount = await this.authProviderRepo.deletePasskey(user, passkeyId);

    if (deletedCount === 0) {
      throw new BusinessException(ErrorCode.PASSKEY_NOT_FOUND, 'Passkey not found');
    }

    return true;
  }
}
