import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { AbilityFactory } from '@roviq/casl';
import type {
  AbilityRule,
  AuthFailureReason,
  AuthScope,
  AuthUser,
  FormHelpMode,
  InstituteContext,
  SignedInUser,
} from '@roviq/common-types';
import {
  assertOwnSession,
  BusinessException,
  DEFAULT_FORM_HELP_MODE,
  ErrorCode,
  failedPasswordRules,
  ResellerStatus,
} from '@roviq/common-types';
import { EventBusService } from '@roviq/event-bus';
import type { AuthSecurityEvent } from '@roviq/notifications';
import { NOTIFICATION_SUBJECTS } from '@roviq/notifications';
import { REDIS_CLIENT } from '@roviq/redis';
import type { Redis } from 'ioredis';
import { AuthEventService } from './auth-event.service.ts';
import type { AuthPayload, InstituteLoginResult, MembershipInfo } from './dto/auth-payload.ts';
import { LoginLockoutService } from './login-lockout.service.ts';
import { MembershipRepository } from './repositories/membership.repository.ts';
import { PlatformMembershipRepository } from './repositories/platform-membership.repository.ts';
import { RefreshTokenRepository } from './repositories/refresh-token.repository.ts';
import { ResellerMembershipRepository } from './repositories/reseller-membership.repository.ts';
import type {
  MembershipWithInstituteAndRole,
  OwnAccountName,
  PlatformMembershipWithRole,
  RefreshTokenWithRelations,
  ResellerMembershipWithResellerAndRole,
  UserRecord,
} from './repositories/types.ts';
import { UserRepository } from './repositories/user.repository.ts';
import {
  MAX_PHONE_SIGN_IN_CANDIDATES,
  parseSignInIdentifier,
  type SignInIdentifier,
} from './sign-in-identifier.ts';
import { recordTokenVersion } from './token-version-cache.ts';

const ACCOUNT_LOCKED_MESSAGE = 'Too many attempts. Try again in 30 minutes.';

// ── Token payload types ──────────────────────────────────

interface AccessTokenPayload {
  sub: string;
  scope: AuthScope;
  tenantId?: string;
  resellerId?: string;
  membershipId: string;
  roleId: string;
  type: 'access';
  /** ROV-96 — first-login enforcement claim. Read by MustChangePasswordGuard via JwtStrategy. */
  mustChangePassword?: boolean;
  /** `users.token_version` at issue; an older value than the user's current one is refused. */
  tv: number;
  /** Set on the token a sign-in code issued; a refreshed token does not carry it. */
  codeSignIn?: boolean;
  // Impersonation fields (optional)
  isImpersonated?: boolean;
  impersonatorId?: string;
  impersonationSessionId?: string;
}

interface RefreshTokenPayload {
  sub: string;
  tokenId: string;
  membershipId: string;
  type: 'refresh';
}

// TTL per scope (seconds)
const ACCESS_TTL_SECONDS: Record<AuthScope, number> = {
  platform: 5 * 60,
  reseller: 10 * 60,
  institute: 15 * 60,
};
const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

interface RefreshMembership {
  scope: AuthScope;
  tenantId?: string;
  resellerId?: string;
  membershipId: string;
  roleId: string;
  roleAbilities: Record<string, unknown>[];
  membershipAbilities: Record<string, unknown>[] | null;
}

interface RequestMeta {
  ip?: string;
  userAgent?: string;
  deviceInfo?: string;
}

/** Refuses a password that fails a rule, naming the rules. */
export function assertNewPasswordAccepted(newPassword: string): void {
  const failedRules = failedPasswordRules(newPassword);
  if (failedRules.length > 0) {
    throw new BusinessException(
      ErrorCode.VALIDATION_FAILED,
      `New password does not meet: ${failedRules.join(', ')}`,
    );
  }
}

function toMembershipInfo(m: MembershipWithInstituteAndRole): MembershipInfo {
  return {
    membershipId: m.id,
    tenantId: m.tenantId,
    roleId: m.roleId,
    instituteName: m.institute.name,
    instituteSlug: m.institute.slug,
    instituteLogoUrl: m.institute.logoUrl ?? undefined,
    roleName: m.role.name,
  };
}

export type LoginAuthMethod = 'password' | 'passkey' | 'whatsapp_code';

type LoginPortal =
  | { scope: 'platform' }
  | { scope: 'reseller'; resellerId: string }
  | { scope: 'institute'; tenantId: string };

@Injectable()
export class AuthService {
  private unusedHash?: Promise<string>;

  constructor(
    private readonly config: ConfigService,
    private readonly jwtService: JwtService,
    private readonly userRepo: UserRepository,
    private readonly membershipRepo: MembershipRepository,
    private readonly platformMembershipRepo: PlatformMembershipRepository,
    private readonly resellerMembershipRepo: ResellerMembershipRepository,
    private readonly refreshTokenRepo: RefreshTokenRepository,
    private readonly authEventService: AuthEventService,
    private readonly abilityFactory: AbilityFactory,
    private readonly lockout: LoginLockoutService,
    private readonly eventBus: EventBusService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  getPreferredLocale(user: SignedInUser): Promise<string | null> {
    return this.userRepo.getPreferredLocale(user);
  }

  async updatePreferredLocale(user: SignedInUser, locale: string | null): Promise<string | null> {
    assertOwnSession(user);
    await this.userRepo.updatePreferredLocale(user, locale);
    return locale;
  }

  /** An impersonator sees the default, not the impersonated account's choice. */
  async getFormHelpMode(user: SignedInUser): Promise<FormHelpMode> {
    if (user.isImpersonated) return DEFAULT_FORM_HELP_MODE;
    return (await this.userRepo.getFormHelpMode(user)) ?? DEFAULT_FORM_HELP_MODE;
  }

  async updateFormHelpMode(user: SignedInUser, mode: FormHelpMode): Promise<FormHelpMode> {
    assertOwnSession(user);
    await this.userRepo.updateFormHelpMode(user, mode);
    return mode;
  }

  // ── Three login mutations ──────────────────────────────

  async adminLogin(username: string, password: string, meta?: RequestMeta): Promise<AuthPayload> {
    const user = await this.verifyCredentials(username, password, 'platform', meta);

    const membership = await this.platformMembershipRepo.findByUserId(user.id);
    if (!membership?.isActive) {
      this.rejectWrongPortal(user.id, 'platform', meta);
    }

    return this.signInToPlatform(user, membership, 'password', meta);
  }

  /** Passkey sign-in to the admin portal: the passkey already proved who the person is. */
  async platformLoginByUserId(
    userId: string,
    authMethod: 'passkey',
    meta?: RequestMeta,
  ): Promise<AuthPayload> {
    const user = await this.findActivePasswordlessUser(userId, 'platform', authMethod, meta);

    const membership = await this.platformMembershipRepo.findByUserId(user.id);
    if (!membership?.isActive) {
      this.refusePasswordless(user.id, 'platform', authMethod, 'NO_PORTAL_ACCESS', meta);
    }

    return this.signInToPlatform(user, membership, authMethod, meta);
  }

  private async signInToPlatform(
    user: UserRecord,
    membership: PlatformMembershipWithRole,
    authMethod: LoginAuthMethod,
    meta?: RequestMeta,
  ): Promise<AuthPayload> {
    const result = await this.issueTokens({
      user,
      authMethod,
      scope: 'platform',
      membershipId: membership.id,
      roleId: membership.roleId,
      roleAbilities: membership.role.abilities as Record<string, unknown>[],
      membershipAbilities: membership.abilities as Record<string, unknown>[] | null,
      meta,
    });

    if (result.user) {
      result.user.abilityRules = await this.getAbilityRules(
        user.id,
        'platform',
        undefined,
        membership.id,
        membership.roleId,
      );
      result.user.primaryNavSlugs = await this.getPrimaryNavSlugs(membership.roleId);
    }

    this.authEventService
      .emit({
        userId: user.id,
        type: 'LOGIN_SUCCESS',
        portal: 'platform',
        scope: 'platform',
        membershipId: membership.id,
        authMethod,
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        deviceInfo: meta?.deviceInfo,
      })
      .catch(() => {});
    this.emitLoginNotification(user.id, { scope: 'platform' }, meta);

    return result;
  }

  async resellerLogin(
    username: string,
    password: string,
    meta?: RequestMeta,
  ): Promise<AuthPayload> {
    const user = await this.verifyCredentials(username, password, 'reseller', meta);

    const m = await this.findUsableResellerMembership(user.id);
    if (!m) {
      this.rejectWrongPortal(user.id, 'reseller', meta);
    }

    return this.signInToReseller(user, m, 'password', meta);
  }

  /** Passkey sign-in to the reseller portal: the passkey already proved who the person is. */
  async resellerLoginByUserId(
    userId: string,
    authMethod: 'passkey',
    meta?: RequestMeta,
  ): Promise<AuthPayload> {
    const user = await this.findActivePasswordlessUser(userId, 'reseller', authMethod, meta);

    const m = await this.findUsableResellerMembership(user.id);
    if (!m) {
      this.refusePasswordless(user.id, 'reseller', authMethod, 'NO_PORTAL_ACCESS', meta);
    }

    return this.signInToReseller(user, m, authMethod, meta);
  }

  private async findUsableResellerMembership(
    userId: string,
  ): Promise<ResellerMembershipWithResellerAndRole | null> {
    const [m] = await this.resellerMembershipRepo.findByUserId(userId);
    if (!m?.reseller.isActive || m.reseller.status !== ResellerStatus.ACTIVE) return null;
    return m;
  }

  private async signInToReseller(
    user: UserRecord,
    m: ResellerMembershipWithResellerAndRole,
    authMethod: LoginAuthMethod,
    meta?: RequestMeta,
  ): Promise<AuthPayload> {
    const result = await this.issueTokens({
      user,
      authMethod,
      scope: 'reseller',
      resellerId: m.resellerId,
      membershipId: m.id,
      roleId: m.roleId,
      roleAbilities: m.role.abilities as Record<string, unknown>[],
      membershipAbilities: m.abilities as Record<string, unknown>[] | null,
      meta,
    });

    this.authEventService
      .emit({
        userId: user.id,
        type: 'LOGIN_SUCCESS',
        portal: 'reseller',
        scope: 'reseller',
        resellerId: m.resellerId,
        membershipId: m.id,
        authMethod,
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        deviceInfo: meta?.deviceInfo,
      })
      .catch(() => {});

    if (result.user) {
      result.user.abilityRules = await this.getAbilityRules(
        user.id,
        'reseller',
        undefined,
        m.id,
        m.roleId,
      );
      result.user.primaryNavSlugs = await this.getPrimaryNavSlugs(m.roleId);
    }
    this.emitLoginNotification(user.id, { scope: 'reseller', resellerId: m.resellerId }, meta);

    return result;
  }

  async instituteLogin(
    username: string,
    password: string,
    meta?: RequestMeta,
  ): Promise<InstituteLoginResult> {
    const user = await this.verifyCredentials(username, password, 'institute', meta);

    const memberships = await this.membershipRepo.findActiveByUserId(user.id);
    if (memberships.length === 0) {
      await this.rejectUnusableInstitute(user.id, 'password', meta);
      this.rejectWrongPortal(user.id, 'institute', meta);
    }

    if (memberships.length === 1) {
      const m = memberships[0];
      const result = await this.issueTokens({
        user,
        scope: 'institute',
        tenantId: m.tenantId,
        resellerId: m.institute.resellerId,
        membershipId: m.id,
        roleId: m.roleId,
        roleAbilities: m.role.abilities as Record<string, unknown>[],
        membershipAbilities: m.abilities as Record<string, unknown>[] | null,
        meta,
      });

      this.authEventService
        .emit({
          userId: user.id,
          type: 'LOGIN_SUCCESS',
          portal: 'institute',
          scope: 'institute',
          tenantId: m.tenantId,
          membershipId: m.id,
          authMethod: 'password',
          ip: meta?.ip,
          userAgent: meta?.userAgent,
          deviceInfo: meta?.deviceInfo,
        })
        .catch(() => {});

      if (result.user) {
        result.user.abilityRules = await this.getAbilityRules(
          user.id,
          'institute',
          m.tenantId,
          m.id,
          m.roleId,
        );
        result.user.primaryNavSlugs = await this.getPrimaryNavSlugs(m.roleId);
      }
      this.emitLoginNotification(user.id, { scope: 'institute', tenantId: m.tenantId }, meta);

      return result;
    }

    // Multiple institutes — return membership list for picker
    const selectionToken = this.jwtService.sign(
      { sub: user.id, purpose: 'institute-selection', authMethod: 'password' },
      { secret: this.config.getOrThrow<string>('JWT_SECRET'), expiresIn: 300 },
    );

    return {
      requiresInstituteSelection: true,
      userId: user.id,
      selectionToken,
      memberships: memberships.map(toMembershipInfo),
    };
  }

  // ── Passkey and sign-in code login (no password, institute scope) ────────

  async instituteLoginByUserId(
    userId: string,
    authMethod: Exclude<LoginAuthMethod, 'password'>,
    meta?: RequestMeta,
  ): Promise<InstituteLoginResult> {
    const found = await this.findActivePasswordlessUser(userId, 'institute', authMethod, meta);

    const memberships = await this.membershipRepo.findActiveByUserId(found.id);
    if (memberships.length === 0) {
      await this.rejectUnusableInstitute(found.id, authMethod, meta);
      this.refusePasswordless(found.id, 'institute', authMethod, 'NO_PORTAL_ACCESS', meta);
    }
    const user =
      authMethod === 'whatsapp_code' && found.mustChangePassword
        ? await this.retireTemporaryPassword(found, meta)
        : found;

    if (memberships.length === 1) {
      const m = memberships[0];
      const result = await this.issueTokens({
        user,
        authMethod,
        scope: 'institute',
        tenantId: m.tenantId,
        resellerId: m.institute.resellerId,
        membershipId: m.id,
        roleId: m.roleId,
        roleAbilities: m.role.abilities as Record<string, unknown>[],
        membershipAbilities: m.abilities as Record<string, unknown>[] | null,
        meta,
      });

      this.authEventService
        .emit({
          userId: user.id,
          type: 'LOGIN_SUCCESS',
          portal: 'institute',
          scope: 'institute',
          tenantId: m.tenantId,
          membershipId: m.id,
          authMethod,
          ip: meta?.ip,
          userAgent: meta?.userAgent,
          deviceInfo: meta?.deviceInfo,
        })
        .catch(() => {});
      this.emitLoginNotification(user.id, { scope: 'institute', tenantId: m.tenantId }, meta);

      return result;
    }

    const selectionToken = this.jwtService.sign(
      { sub: user.id, purpose: 'institute-selection', authMethod },
      { secret: this.config.getOrThrow<string>('JWT_SECRET'), expiresIn: 300 },
    );

    return {
      requiresInstituteSelection: true,
      userId: user.id,
      selectionToken,
      memberships: memberships.map(toMembershipInfo),
    };
  }

  /**
   * Where the signed-in person can switch to: their active memberships in usable institutes, the
   * current one included, in the order sign-in lists them.
   */
  async listOwnMemberships(actor: AuthUser): Promise<MembershipInfo[]> {
    assertOwnSession(actor);
    const memberships = await this.membershipRepo.findActiveByUserId(actor.userId);
    return memberships.map(toMembershipInfo);
  }

  // ── Institute selection (after multi-institute login) ──

  async selectInstitute(
    selectionToken: string,
    membershipId: string,
    meta?: RequestMeta,
  ): Promise<AuthPayload> {
    let userId: string;
    let authMethod: LoginAuthMethod;
    try {
      const payload = this.jwtService.verify<{
        sub: string;
        purpose: string;
        authMethod: LoginAuthMethod;
      }>(selectionToken, {
        secret: this.config.getOrThrow<string>('JWT_SECRET'),
      });
      if (payload.purpose !== 'institute-selection') {
        throw new Error('wrong purpose');
      }
      userId = payload.sub;
      authMethod = payload.authMethod;
    } catch {
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Invalid or expired selection token');
    }

    const membership = await this.membershipRepo.findByIdAndUser(membershipId, userId);
    if (membership?.status !== 'ACTIVE') {
      throw new BusinessException(ErrorCode.NO_ACTIVE_MEMBERSHIP, 'No active membership found');
    }

    const user = await this.userRepo.findById(userId);
    if (user?.status !== 'ACTIVE') {
      throw new BusinessException(ErrorCode.ACCOUNT_INACTIVE, 'User not found or inactive');
    }

    const result = await this.issueTokens({
      user,
      authMethod,
      scope: 'institute',
      tenantId: membership.tenantId,
      resellerId: membership.institute.resellerId,
      membershipId: membership.id,
      roleId: membership.roleId,
      roleAbilities: membership.role.abilities as Record<string, unknown>[],
      membershipAbilities: membership.abilities as Record<string, unknown>[] | null,
      meta,
    });

    if (result.user) {
      result.user.abilityRules = await this.getAbilityRules(
        user.id,
        'institute',
        membership.tenantId,
        membership.id,
        membership.roleId,
      );
      result.user.primaryNavSlugs = await this.getPrimaryNavSlugs(membership.roleId);
    }

    // Multi-institute login completes here (single-institute completes in
    // instituteLogin). Emit the same login-success signals so the audit
    // trail + login notification pipeline fire regardless of which path
    // the user took.
    this.authEventService
      .emit({
        userId: user.id,
        type: 'LOGIN_SUCCESS',
        portal: 'institute',
        scope: 'institute',
        tenantId: membership.tenantId,
        membershipId: membership.id,
        authMethod,
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        deviceInfo: meta?.deviceInfo,
      })
      .catch(() => {});

    this.emitLoginNotification(
      user.id,
      { scope: 'institute', tenantId: membership.tenantId },
      meta,
    );

    return result;
  }

  // ── Institute switching (already authenticated) ────────

  async switchInstitute(
    current: InstituteContext,
    targetMembershipId: string,
    currentRefreshToken: string,
    meta?: RequestMeta,
  ): Promise<AuthPayload> {
    // An impersonation token must never be traded for a renewable session.
    if (current.isImpersonated) {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        'Cannot switch institute while impersonating',
      );
    }
    const userId = current.userId;

    const currentToken = await this.refreshTokenRepo.findByHash(
      this.hashToken(currentRefreshToken),
    );
    if (!currentToken || currentToken.userId !== userId) {
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Invalid refresh token');
    }

    const membership = await this.membershipRepo.findByIdAndUser(targetMembershipId, userId);
    if (membership?.status !== 'ACTIVE') {
      throw new BusinessException(
        ErrorCode.NO_ACTIVE_MEMBERSHIP,
        'No active membership for target institute',
      );
    }

    const user = await this.userRepo.findById(userId);
    if (user?.status !== 'ACTIVE') {
      throw new BusinessException(ErrorCode.ACCOUNT_INACTIVE, 'User not found or inactive');
    }

    // Revoked only once the switch is certain, so a rejected switch keeps the
    // session. `USER_INITIATED`: replaying the old token must not cascade.
    await this.refreshTokenRepo.revoke(currentToken.id, 'USER_INITIATED');

    const result = await this.issueTokens({
      user,
      scope: 'institute',
      tenantId: membership.tenantId,
      resellerId: membership.institute.resellerId,
      membershipId: membership.id,
      roleId: membership.roleId,
      roleAbilities: membership.role.abilities as Record<string, unknown>[],
      membershipAbilities: membership.abilities as Record<string, unknown>[] | null,
      meta,
    });

    if (result.user) {
      result.user.abilityRules = await this.getAbilityRules(
        user.id,
        'institute',
        membership.tenantId,
        membership.id,
        membership.roleId,
      );
      result.user.primaryNavSlugs = await this.getPrimaryNavSlugs(membership.roleId);
    }

    this.authEventService
      .emit({
        userId,
        type: 'INSTITUTE_SWITCH',
        scope: 'institute',
        tenantId: membership.tenantId,
        membershipId: membership.id,
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        deviceInfo: meta?.deviceInfo,
        metadata: {
          from_tenant_id: current.tenantId,
          to_tenant_id: membership.tenantId,
        },
      })
      .catch(() => {});

    return result;
  }

  // ── Token refresh ──────────────────────────────────────

  async refreshToken(token: string, meta?: RequestMeta): Promise<AuthPayload> {
    const payload = this.verifyRefreshTokenPayload(token);
    const storedToken = await this.loadAndValidateStoredRefreshToken(token, payload, meta);

    // Fresh DB read so the new access token reflects the current status and
    // mustChangePassword, not the values joined onto the token row.
    const user = await this.userRepo.findById(storedToken.user.id);
    if (!user) {
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Invalid refresh token');
    }
    if (user.status !== 'ACTIVE') {
      throw new BusinessException(ErrorCode.ACCOUNT_INACTIVE, 'User not found or inactive');
    }

    const scope = storedToken.membershipScope as AuthScope;
    const membership = await this.resolveRefreshMembership(scope, user.id, payload.membershipId);

    // Rotated only after the membership check: a rejected refresh must not
    // leave a `ROTATION` row behind, or the client's retry would trip reuse
    // detection and revoke the user's sessions in other institutes.
    await this.refreshTokenRepo.revoke(storedToken.id, 'ROTATION');

    const result = await this.issueTokens({ user, ...membership, meta });

    this.authEventService
      .emit({
        userId: user.id,
        type: 'TOKEN_REFRESH',
        scope,
        tenantId: membership.tenantId,
        resellerId: scope === 'reseller' ? membership.resellerId : undefined,
        membershipId: membership.membershipId,
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        deviceInfo: meta?.deviceInfo,
      })
      .catch(() => {});

    return result;
  }

  // ── Logout ─────────────────────────────────────────────

  /** Ends the caller's current session only; other devices stay signed in. */
  async logout(current: AuthUser, currentRefreshToken: string, meta?: RequestMeta): Promise<void> {
    // The impersonator holds no session of the target; nothing here is theirs to end.
    assertOwnSession(current);

    // A token that is already revoked is not found: logging out twice succeeds.
    const session = await this.refreshTokenRepo.findByHash(this.hashToken(currentRefreshToken));
    if (session) {
      if (session.userId !== current.userId) {
        throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Invalid refresh token');
      }
      await this.refreshTokenRepo.revoke(session.id, 'USER_INITIATED');
    }

    this.authEventService
      .emit({
        userId: current.userId,
        type: 'LOGOUT',
        scope: current.scope,
        tenantId: current.scope === 'institute' ? current.tenantId : undefined,
        resellerId: current.scope === 'reseller' ? current.resellerId : undefined,
        membershipId: current.membershipId,
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        deviceInfo: meta?.deviceInfo,
      })
      .catch(() => {});
  }

  // ── Session management ─────────────────────────────────

  async getActiveSessions(user: SignedInUser, currentRefreshToken: string) {
    const tokenHash = createHash('sha256').update(currentRefreshToken).digest('hex');
    const sessions = await this.refreshTokenRepo.findOwnActive(user);
    if (!sessions.some((session) => session.tokenHash === tokenHash)) {
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Invalid refresh token');
    }
    return sessions.map((session) => ({
      ...session,
      isCurrent: session.tokenHash === tokenHash,
    }));
  }

  async revokeSession(user: SignedInUser, sessionId: string): Promise<void> {
    const revoked = await this.refreshTokenRepo.revokeOwn(user, sessionId, 'USER_INITIATED');
    if (!revoked) throw new BusinessException(ErrorCode.SESSION_NOT_FOUND, 'Session not found');
  }

  async revokeAllOtherSessions(
    user: SignedInUser,
    currentRefreshToken: string,
    meta?: RequestMeta,
  ): Promise<void> {
    assertOwnSession(user);
    const userId = user.userId;
    const tokenHash = createHash('sha256').update(currentRefreshToken).digest('hex');
    const currentToken = await this.refreshTokenRepo.findByHash(tokenHash);
    if (!currentToken || currentToken.userId !== userId) {
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Invalid refresh token');
    }
    await this.refreshTokenRepo.revokeAllOtherForUser(user, currentToken.id, 'USER_INITIATED');

    this.authEventService
      .emit({
        userId,
        type: 'ALL_SESSIONS_REVOKED',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        deviceInfo: meta?.deviceInfo,
        metadata: { reason: 'user_initiated' },
      })
      .catch(() => {});
  }

  // ── User queries ───────────────────────────────────────

  /** The signed-in person's own account. */
  getOwnAccountName(user: SignedInUser): Promise<OwnAccountName | null> {
    return this.userRepo.findOwnName(user);
  }

  async verifyPassword(user: SignedInUser, password: string): Promise<boolean> {
    const account = await this.userRepo.findOwn(user);
    if (!account) return false;
    return verify(account.passwordHash, password);
  }

  // ── Password change (ROV-96) ───────────────────────────

  /**
   * Rotate the authenticated user's password.
   *
   * 1. Verify current password.
   * 2. Validate new password (min length, must differ from current).
   * 3. Hash + persist; clears `must_change_password`, bumps `password_changed_at`.
   * 4. Revoke ALL refresh tokens for the user — caller must re-login on next request.
   * 5. Emit `PASSWORD_CHANGE` + `ALL_SESSIONS_REVOKED` auth events (fire-and-forget).
   *
   * Returns void on success. The resolver maps that to `Boolean!` so callers
   * always get a definitive yes/no instead of a token blob.
   */
  async changePassword(
    actor: SignedInUser,
    currentPassword: string,
    newPassword: string,
    meta?: RequestMeta,
  ): Promise<void> {
    assertOwnSession(actor);
    if (currentPassword === newPassword) {
      throw new BusinessException(
        ErrorCode.PASSWORD_UNCHANGED,
        'New password must differ from current password',
      );
    }
    const failedRules = failedPasswordRules(newPassword);
    if (failedRules.length > 0) {
      throw new BusinessException(
        ErrorCode.VALIDATION_FAILED,
        `New password does not meet: ${failedRules.join(', ')}`,
      );
    }

    // This endpoint is behind GqlAuthGuard — userId is taken from the signed
    // JWT, not from user input. A null findById result means the account was
    // deleted mid-session; it is not an enumeration surface.
    const user = await this.userRepo.findOwn(actor);
    if (!user) {
      throw new BusinessException(
        ErrorCode.CURRENT_PASSWORD_INCORRECT,
        'Current password is incorrect',
      );
    }

    const valid = await verify(user.passwordHash, currentPassword);
    if (!valid) {
      throw new BusinessException(
        ErrorCode.CURRENT_PASSWORD_INCORRECT,
        'Current password is incorrect',
      );
    }

    await this.storeNewPassword(actor, newPassword, meta);
  }

  /**
   * Sets a password without the current one. Only for the session a sign-in code has just
   * opened: the code proved the person holds the account's number, and an account that has
   * only ever been opened with codes has no password its owner knows.
   */
  async setPassword(actor: AuthUser, newPassword: string, meta?: RequestMeta): Promise<void> {
    assertOwnSession(actor);
    if (actor.codeSignIn !== true) {
      throw new BusinessException(
        ErrorCode.SIGN_IN_CODE_REQUIRED,
        'Sign in with a code again to set a password',
      );
    }
    await this.setPasswordAfterCode(actor, newPassword, meta);
  }

  /**
   * Sets a password for a caller who has proven, with a code on the account's own number, that
   * they hold it: the sign-in that issued this token, or a code `SignInCodeService` just checked.
   */
  async setPasswordAfterCode(
    actor: AuthUser,
    newPassword: string,
    meta?: RequestMeta,
  ): Promise<void> {
    assertOwnSession(actor);
    assertNewPasswordAccepted(newPassword);
    await this.storeNewPassword(actor, newPassword, meta);
  }

  /**
   * The first sign-in with a code ends the temporary password: whoever created the account
   * knows it, and its owner will never type it. The account keeps no usable password until
   * its owner sets one (`setPassword`).
   */
  private async retireTemporaryPassword(user: UserRecord, meta?: RequestMeta): Promise<UserRecord> {
    const unusable = await hash(randomBytes(32).toString('base64url'));
    const tokenVersion = await this.userRepo.retireTemporaryPassword(user.id, unusable);
    if (tokenVersion === null) return user;
    await this.refreshTokenRepo.revokeAllForUser(user.id, 'PASSWORD_CHANGE');
    await recordTokenVersion(this.redis, user.id, tokenVersion);
    this.authEventService
      .emit({
        userId: user.id,
        type: 'ALL_SESSIONS_REVOKED',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        deviceInfo: meta?.deviceInfo,
        metadata: { reason: 'temporary_password_retired' },
      })
      .catch(() => {});
    return { ...user, passwordHash: unusable, mustChangePassword: false, tokenVersion };
  }

  private async storeNewPassword(
    actor: SignedInUser,
    newPassword: string,
    meta?: RequestMeta,
  ): Promise<void> {
    const userId = actor.userId;
    const newHash = await hash(newPassword);
    const tokenVersion = await this.userRepo.updatePassword(actor, newHash);
    await this.refreshTokenRepo.revokeAllOwn(actor, 'PASSWORD_CHANGE');
    // Ends the access tokens already issued, on their next request.
    await recordTokenVersion(this.redis, userId, tokenVersion);

    this.authEventService
      .emit({
        userId,
        type: 'PASSWORD_CHANGE',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        deviceInfo: meta?.deviceInfo,
      })
      .catch(() => {});

    this.authEventService
      .emit({
        userId,
        type: 'ALL_SESSIONS_REVOKED',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        deviceInfo: meta?.deviceInfo,
        metadata: { reason: 'password_change' },
      })
      .catch(() => {});
  }

  // ── Private: refresh-token validation ──────────────────

  /**
   * Verify the JWT signature + `type: 'refresh'` claim. Throws
   * `SESSION_EXPIRED` on a malformed/tampered/wrong-secret token or a
   * non-refresh token type. Pulling this out of `refreshToken()` keeps that
   * method's cyclomatic complexity within the Biome budget.
   */
  private verifyRefreshTokenPayload(token: string): RefreshTokenPayload {
    let payload: RefreshTokenPayload;
    try {
      payload = this.jwtService.verify<RefreshTokenPayload>(token, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Invalid refresh token');
    }

    if (payload.type !== 'refresh') {
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Invalid token type');
    }

    return payload;
  }

  /**
   * Look the refresh token up by its embedded `tokenId`, diff against the
   * presented raw token's hash, and enforce every revocation / expiry /
   * password-fence invariant. Returns the validated row so the caller can
   * rotate it.
   *
   * Reuse detection is reason-aware: we cascade-revoke the whole family
   * only when the presented token was revoked via `ROTATION` (the
   * canonical "attacker replayed the rotated token" signal) or has no
   * known reason. User-initiated / password-change / admin-revoked tokens raise a
   * plain "revoked" error and leave sibling sessions alive — preserving
   * the `revokeAllOtherSessions` keep-alive guarantee.
   *
   * Impersonation tokens are non-renewable (Auth PRD §10.3 invariant #7):
   * the code exchange path never creates a refresh-token row, so the
   * lookup returns null and we surface a generic "invalid" error.
   */
  private async loadAndValidateStoredRefreshToken(
    rawToken: string,
    payload: RefreshTokenPayload,
    meta?: RequestMeta,
  ): Promise<RefreshTokenWithRelations> {
    const tokenHash = this.hashToken(rawToken);
    const storedToken = await this.refreshTokenRepo.findByIdWithRelations(payload.tokenId);

    if (!storedToken || storedToken.tokenHash !== tokenHash) {
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Invalid refresh token');
    }

    if (storedToken.revokedAt) {
      const isRotationReuse =
        storedToken.revokedReason === null || storedToken.revokedReason === 'ROTATION';
      if (isRotationReuse) {
        await this.refreshTokenRepo.revokeAllForUser(storedToken.userId, 'ROTATION');
        this.authEventService
          .emit({
            userId: storedToken.userId,
            type: 'ALL_SESSIONS_REVOKED',
            ip: meta?.ip,
            userAgent: meta?.userAgent,
            deviceInfo: meta?.deviceInfo,
            metadata: { reason: 'token_reuse' },
          })
          .catch(() => {});
        throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Refresh token reuse detected');
      }
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Refresh token revoked');
    }

    if (storedToken.expiresAt < new Date()) {
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Refresh token expired');
    }

    const storedUser = storedToken.user;
    if (storedUser.passwordChangedAt && storedToken.createdAt < storedUser.passwordChangedAt) {
      await this.refreshTokenRepo.revoke(storedToken.id, 'PASSWORD_CHANGE');
      throw new BusinessException(
        ErrorCode.PASSWORD_CHANGED,
        'Password changed — please re-authenticate',
      );
    }

    return storedToken;
  }

  /**
   * The membership a refresh token was issued for, re-read so a deactivated
   * membership, suspended reseller or deleted institute stops refreshing.
   */
  private async resolveRefreshMembership(
    scope: AuthScope,
    userId: string,
    membershipId: string,
  ): Promise<RefreshMembership> {
    if (scope === 'platform') {
      const membership = await this.platformMembershipRepo.findByUserId(userId);
      if (!membership || membership.id !== membershipId) {
        throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'No active platform membership');
      }
      return {
        scope: 'platform',
        membershipId: membership.id,
        roleId: membership.roleId,
        roleAbilities: membership.role.abilities as Record<string, unknown>[],
        membershipAbilities: membership.abilities as Record<string, unknown>[] | null,
      };
    }

    if (scope === 'reseller') {
      const memberships = await this.resellerMembershipRepo.findByUserId(userId);
      const m = memberships.find((candidate) => candidate.id === membershipId);
      if (!m) {
        throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'No active reseller membership');
      }
      if (!m.reseller.isActive || m.reseller.status !== ResellerStatus.ACTIVE) {
        throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Reseller account suspended');
      }
      return {
        scope: 'reseller',
        resellerId: m.resellerId,
        membershipId: m.id,
        roleId: m.roleId,
        roleAbilities: m.role.abilities as Record<string, unknown>[],
        membershipAbilities: m.abilities as Record<string, unknown>[] | null,
      };
    }

    const m = await this.membershipRepo.findByIdAndUser(membershipId, userId);
    if (!m) {
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'No active institute membership');
    }
    return {
      scope: 'institute',
      tenantId: m.tenantId,
      resellerId: m.institute.resellerId,
      membershipId: m.id,
      roleId: m.roleId,
      roleAbilities: m.role.abilities as Record<string, unknown>[],
      membershipAbilities: m.abilities as Record<string, unknown>[] | null,
    };
  }

  /**
   * Correct password, no usable account in this portal. Same error as a wrong
   * password so the response does not confirm the credentials.
   */
  /**
   * The caller proved who they are, so they may be told why they cannot enter: every
   * institute they belong to is waiting for activation, inactive, suspended or rejected.
   */
  private async rejectUnusableInstitute(
    userId: string,
    authMethod: LoginAuthMethod,
    meta?: RequestMeta,
  ): Promise<void> {
    if (!(await this.membershipRepo.hasMembershipInUnusableInstitute(userId))) return;
    this.emitLoginFailed({ userId, portal: 'institute', authMethod }, 'NO_PORTAL_ACCESS', meta);
    throw new BusinessException(ErrorCode.INSTITUTE_NOT_ACTIVE, 'Your institute is not active');
  }

  private rejectWrongPortal(userId: string, portal: AuthScope, meta?: RequestMeta): never {
    this.emitLoginFailed({ userId, portal, authMethod: 'password' }, 'NO_PORTAL_ACCESS', meta);
    throw new BusinessException(ErrorCode.INVALID_CREDENTIALS, 'Invalid credentials');
  }

  private async findActivePasswordlessUser(
    userId: string,
    portal: AuthScope,
    authMethod: Exclude<LoginAuthMethod, 'password'>,
    meta?: RequestMeta,
  ): Promise<UserRecord> {
    const found = await this.userRepo.findById(userId);
    if (found?.status !== 'ACTIVE') {
      this.refusePasswordless(found?.id, portal, authMethod, 'ACCOUNT_INACTIVE', meta);
    }
    return found;
  }

  /**
   * A refused passkey answers like an unknown passkey, so the answer does not say whether the
   * passkey belongs to an account somewhere else.
   */
  private refusePasswordless(
    userId: string | undefined,
    portal: AuthScope,
    authMethod: Exclude<LoginAuthMethod, 'password'>,
    failureReason: 'ACCOUNT_INACTIVE' | 'NO_PORTAL_ACCESS',
    meta?: RequestMeta,
  ): never {
    this.emitLoginFailed({ userId, portal, authMethod }, failureReason, meta);
    if (authMethod === 'passkey') {
      throw new BusinessException(ErrorCode.PASSKEY_AUTHENTICATION_FAILED, 'Invalid credentials');
    }
    if (failureReason === 'ACCOUNT_INACTIVE') {
      throw new BusinessException(ErrorCode.INVALID_CREDENTIALS, 'Invalid credentials');
    }
    throw new BusinessException(ErrorCode.ACCOUNT_NOT_FOUND, 'No account found');
  }

  private emitLoginFailed(
    attempt: {
      userId?: string;
      portal: AuthScope;
      authMethod: LoginAuthMethod;
      usernameLower?: string;
    },
    failureReason: AuthFailureReason,
    meta?: RequestMeta,
  ): void {
    this.authEventService
      .emit({
        userId: attempt.userId,
        type: 'LOGIN_FAILED',
        portal: attempt.portal,
        authMethod: attempt.authMethod,
        failureReason,
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        deviceInfo: meta?.deviceInfo,
        // Present only when the attempt is not tied to a user row.
        metadata: attempt.usernameLower ? { username_lower: attempt.usernameLower } : undefined,
      })
      .catch(() => {});
  }

  // ── Private: credential verification ───────────────────

  private async verifyCredentials(
    username: string,
    password: string,
    portal: AuthScope,
    meta?: RequestMeta,
  ): Promise<UserRecord> {
    const identifier = parseSignInIdentifier(username);
    const usernameLower = identifier.key;
    const authMethod = 'password';

    // Checked before the user lookup: a locked identifier costs no account read.
    if (await this.lockout.isLocked(usernameLower)) {
      this.emitLoginFailed({ portal, authMethod, usernameLower }, 'ACCOUNT_LOCKED', meta);
      throw new BusinessException(ErrorCode.ACCOUNT_LOCKED, ACCOUNT_LOCKED_MESSAGE);
    }

    const candidates = await this.findSignInCandidates(username, identifier);
    // Every attempt costs the same number of password checks, whatever the lookup found, so
    // the time an answer takes does not say whether an account exists or how many carry a number.
    const checks = identifier.phone ? MAX_PHONE_SIGN_IN_CANDIDATES : 1;
    if (candidates.length === 0) {
      await this.spendPasswordChecks(password, checks);
      this.emitLoginFailed({ portal, authMethod, usernameLower }, 'UNKNOWN_USER', meta);
      return this.rejectFailedAttempt([usernameLower], portal, meta);
    }
    // An account named by its email or number keeps the lock and the failure count of its
    // Roviq ID, so the three ways of naming it share one limit. A locked account is left out
    // and the others on the number are still tried.
    const lockKeys = [
      ...new Set([usernameLower, ...candidates.map((c) => c.username.toLowerCase())]),
    ];
    const only = candidates.length === 1 ? candidates[0].id : undefined;
    const open: UserRecord[] = [];
    for (const candidate of candidates) {
      const key = candidate.username.toLowerCase();
      if (key === usernameLower || !(await this.lockout.isLocked(key))) open.push(candidate);
    }
    if (open.length === 0) {
      this.emitLoginFailed({ userId: only, portal, authMethod }, 'ACCOUNT_LOCKED', meta);
      throw new BusinessException(ErrorCode.ACCOUNT_LOCKED, ACCOUNT_LOCKED_MESSAGE);
    }

    const active = open.filter((c) => c.status === 'ACTIVE');
    const matches: UserRecord[] = [];
    for (const candidate of active) {
      if (await verify(candidate.passwordHash, password)) matches.push(candidate);
    }
    await this.spendPasswordChecks(password, checks - active.length);
    if (active.length === 0) {
      this.emitLoginFailed({ userId: only, portal, authMethod }, 'ACCOUNT_INACTIVE', meta);
      return this.rejectFailedAttempt(lockKeys, portal, meta);
    }
    // Two accounts on one number with one password: nothing says which one is meant.
    if (matches.length !== 1) {
      this.emitLoginFailed({ userId: only, portal, authMethod }, 'INVALID_PASSWORD', meta);
      return this.rejectFailedAttempt(lockKeys, portal, meta);
    }

    await Promise.all(lockKeys.map((key) => this.lockout.clearOnSuccess(key)));
    return matches[0];
  }

  /** Checks the password against a hash no account has, `times` times. */
  private async spendPasswordChecks(password: string, times: number): Promise<void> {
    this.unusedHash ??= hash(randomUUID());
    const unusedHash = await this.unusedHash;
    for (let i = 0; i < times; i++) await verify(unusedHash, password);
  }

  /**
   * The accounts the typed text may mean. A Roviq ID wins, because another account's Roviq ID
   * may be this text; then the email, when one account has it; then the mobile number, which
   * may be on several accounts: the password picks among them.
   */
  private async findSignInCandidates(
    typed: string,
    identifier: SignInIdentifier,
  ): Promise<UserRecord[]> {
    const byUsername = await this.userRepo.findByUsername(typed);
    if (byUsername) return [byUsername];
    if (identifier.mayBeEmail) {
      const byEmail = await this.userRepo.findByEmail(typed.trim());
      return byEmail.length === 1 ? byEmail : [];
    }
    if (identifier.phone) {
      const byPhone = await this.userRepo.findByPhone(
        identifier.phone,
        MAX_PHONE_SIGN_IN_CANDIDATES + 1,
      );
      return byPhone.length > MAX_PHONE_SIGN_IN_CANDIDATES ? [] : byPhone;
    }
    return [];
  }

  /** Counts the failure toward lockout, then refuses with the error the caller is allowed to see. */
  private async rejectFailedAttempt(
    lockKeys: string[],
    portal: AuthScope,
    meta?: RequestMeta,
  ): Promise<never> {
    const results = await Promise.all(
      lockKeys.map((key) => this.lockout.recordFailure(key, portal, meta)),
    );
    if (results.some((result) => result.locked)) {
      throw new BusinessException(ErrorCode.ACCOUNT_LOCKED, ACCOUNT_LOCKED_MESSAGE);
    }
    throw new BusinessException(ErrorCode.INVALID_CREDENTIALS, 'Invalid credentials');
  }

  // ── Ability rules (CASL) ──────────────────────────────

  async getAbilityRules(
    userId: string,
    scope: AuthScope,
    tenantId: string | undefined,
    membershipId: string,
    roleId: string,
  ): Promise<AbilityRule[]> {
    const ability = await this.abilityFactory.createForUser({
      userId,
      scope,
      tenantId,
      membershipId,
      roleId,
    });
    return ability.rules as AbilityRule[];
  }

  async getPrimaryNavSlugs(roleId: string): Promise<string[]> {
    return this.abilityFactory.getPrimaryNavSlugs(roleId);
  }

  // ── Login notification (NATS) ────────────────────────

  emitLoginNotification(userId: string, portal: LoginPortal, meta?: RequestMeta): void {
    const event: AuthSecurityEvent = {
      tenantId: portal.scope === 'institute' ? portal.tenantId : null,
      userId,
      eventType: 'LOGIN',
      metadata: {
        ip: meta?.ip,
        userAgent: meta?.userAgent,
      },
      scope: portal.scope,
      resellerId: portal.scope === 'reseller' ? portal.resellerId : null,
    };
    this.eventBus.emit(NOTIFICATION_SUBJECTS.AUTH_SECURITY, event);
  }

  // ── Private: unified token issuance ────────────────────

  private async issueTokens(opts: {
    user: Omit<UserRecord, 'passwordHash'>;
    scope: AuthScope;
    tenantId?: string;
    resellerId?: string;
    membershipId: string;
    roleId: string;
    roleAbilities: Record<string, unknown>[];
    membershipAbilities: Record<string, unknown>[] | null;
    /** How the person proved who they are; only a sign-in code leaves a mark on the token. */
    authMethod?: LoginAuthMethod;
    meta?: RequestMeta;
  }): Promise<AuthPayload> {
    const tokenId = randomUUID();

    const accessPayload: AccessTokenPayload = {
      sub: opts.user.id,
      scope: opts.scope,
      ...(opts.tenantId && { tenantId: opts.tenantId }),
      ...(opts.resellerId && { resellerId: opts.resellerId }),
      membershipId: opts.membershipId,
      roleId: opts.roleId,
      type: 'access',
      mustChangePassword: opts.user.mustChangePassword ?? false,
      tv: opts.user.tokenVersion,
      ...(opts.authMethod === 'whatsapp_code' && { codeSignIn: true }),
    };

    const refreshPayload: RefreshTokenPayload = {
      sub: opts.user.id,
      tokenId,
      membershipId: opts.membershipId,
      type: 'refresh',
    };

    const accessToken = this.jwtService.sign(accessPayload, {
      secret: this.config.getOrThrow<string>('JWT_SECRET'),
      expiresIn: ACCESS_TTL_SECONDS[opts.scope],
    });

    const refreshToken = this.jwtService.sign(refreshPayload, {
      secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
      expiresIn: REFRESH_TTL_SECONDS,
    });

    const tokenHash = this.hashToken(refreshToken);
    const expiresAt = new Date(Date.now() + REFRESH_TTL_SECONDS * 1000);

    await this.refreshTokenRepo.create({
      id: tokenId,
      tokenHash,
      userId: opts.user.id,
      tenantId: opts.tenantId ?? null,
      membershipId: opts.membershipId,
      membershipScope: opts.scope,
      expiresAt,
      ipAddress: opts.meta?.ip,
      userAgent: opts.meta?.userAgent,
      deviceInfo: opts.meta?.deviceInfo,
    });

    return {
      accessToken,
      refreshToken,
      user: {
        id: opts.user.id,
        username: opts.user.username,
        email: opts.user.email,
        scope: opts.scope,
        tenantId: opts.tenantId,
        resellerId: opts.resellerId,
        membershipId: opts.membershipId,
        roleId: opts.roleId,
        abilityRules: this.mergeAbilities(opts.roleAbilities, opts.membershipAbilities),
      },
    };
  }

  private mergeAbilities(
    roleAbilities: Record<string, unknown>[] | unknown,
    membershipAbilities: Record<string, unknown>[] | null | unknown,
  ): AbilityRule[] {
    const role = Array.isArray(roleAbilities) ? roleAbilities : [];
    const member = Array.isArray(membershipAbilities) ? membershipAbilities : [];
    return [...role, ...member] as AbilityRule[];
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
