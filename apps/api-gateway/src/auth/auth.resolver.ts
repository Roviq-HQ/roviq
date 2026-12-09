import { UseGuards } from '@nestjs/common';
import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import { NoAudit } from '@roviq/audit';
import { assertTenantContext, CurrentUser, GqlAuthGuard } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { RateLimit } from '../common/rate-limit/rate-limit.decorator.ts';
import { AuthService } from './auth.service.ts';
import { AllowWhenPasswordChangeRequired } from './decorators/allow-when-password-change-required.decorator.ts';
import {
  AuthPayload,
  InstituteLoginResult,
  MembershipInfo,
  SessionInfo,
  UserType,
} from './dto/auth-payload.ts';
import { ChangePasswordArgs } from './dto/change-password.args.ts';
import { FormHelpMode } from './dto/form-help-mode.enum.ts';
import { UpdateLocaleInput } from './dto/update-locale.input.ts';
import { extractMeta, type GqlContext } from './gql-context.ts';

@Resolver()
export class AuthResolver {
  constructor(private readonly authService: AuthService) {}

  // ── Three login mutations ──────────────────────────────

  @NoAudit()
  @Mutation(() => AuthPayload)
  @RateLimit('signIn')
  async adminLogin(
    @Args('username') username: string,
    @Args('password') password: string,
    @Context() ctx: GqlContext,
  ): Promise<AuthPayload> {
    return this.authService.adminLogin(username, password, extractMeta(ctx));
  }

  @NoAudit()
  @Mutation(() => AuthPayload)
  @RateLimit('signIn')
  async resellerLogin(
    @Args('username') username: string,
    @Args('password') password: string,
    @Context() ctx: GqlContext,
  ): Promise<AuthPayload> {
    return this.authService.resellerLogin(username, password, extractMeta(ctx));
  }

  @NoAudit()
  @Mutation(() => InstituteLoginResult)
  @RateLimit('signIn')
  async instituteLogin(
    @Args('username') username: string,
    @Args('password') password: string,
    @Context() ctx: GqlContext,
  ): Promise<InstituteLoginResult> {
    return this.authService.instituteLogin(username, password, extractMeta(ctx));
  }

  // ── Institute selection (multi-institute flow) ─────────

  @NoAudit()
  @Mutation(() => AuthPayload)
  @RateLimit('signIn')
  async selectInstitute(
    @Args('selectionToken') selectionToken: string,
    @Args('membershipId') membershipId: string,
    @Context() ctx: GqlContext,
  ): Promise<AuthPayload> {
    return this.authService.selectInstitute(selectionToken, membershipId, extractMeta(ctx));
  }

  // ── Institute switching ────────────────────────────────

  @NoAudit()
  @Mutation(() => AuthPayload)
  @UseGuards(GqlAuthGuard)
  @RateLimit('signIn')
  async switchInstitute(
    @Args('membershipId') membershipId: string,
    @Args('currentRefreshToken') currentRefreshToken: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<AuthPayload> {
    assertTenantContext(user);
    return this.authService.switchInstitute(
      user,
      membershipId,
      currentRefreshToken,
      extractMeta(ctx),
    );
  }

  @Query(() => [MembershipInfo], {
    description:
      'The institutes and roles you can switch to with `switchInstitute`: your active memberships in active institutes, the current one included, in the order sign-in lists them. Not available in an impersonation session.',
  })
  @UseGuards(GqlAuthGuard)
  async myMemberships(@CurrentUser() user: AuthUser): Promise<MembershipInfo[]> {
    assertTenantContext(user);
    return this.authService.listOwnMemberships(user);
  }

  // ── Token refresh ──────────────────────────────────────

  @NoAudit()
  @Mutation(() => AuthPayload)
  @RateLimit('refresh')
  async refreshToken(
    @Args('token') token: string,
    @Context() ctx: GqlContext,
  ): Promise<AuthPayload> {
    return this.authService.refreshToken(token, extractMeta(ctx));
  }

  // ── Logout ─────────────────────────────────────────────

  @NoAudit()
  @Mutation(() => Boolean)
  @UseGuards(GqlAuthGuard)
  @AllowWhenPasswordChangeRequired()
  async logout(
    @Args('currentRefreshToken', {
      description: 'Refresh token of the session to end. Other sessions stay signed in.',
    })
    currentRefreshToken: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<boolean> {
    await this.authService.logout(user, currentRefreshToken, extractMeta(ctx));
    return true;
  }

  // ── Session management ─────────────────────────────────

  @Query(() => [SessionInfo])
  @UseGuards(GqlAuthGuard)
  async mySessions(
    @Args('currentRefreshToken', {
      description: 'Identifies the current session without returning token hashes.',
    })
    currentRefreshToken: string,
    @CurrentUser() user: AuthUser,
  ): Promise<SessionInfo[]> {
    const sessions = await this.authService.getActiveSessions(user, currentRefreshToken);
    return sessions.map((s) => ({
      id: s.id,
      deviceInfo: s.deviceInfo ?? undefined,
      ipAddress: s.ipAddress ?? undefined,
      userAgent: s.userAgent ?? undefined,
      lastUsedAt: s.lastUsedAt ?? undefined,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      isCurrent: s.isCurrent,
    }));
  }

  @Mutation(() => Boolean)
  @UseGuards(GqlAuthGuard)
  async revokeSession(
    @Args('sessionId') sessionId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<boolean> {
    await this.authService.revokeSession(user, sessionId);
    return true;
  }

  @NoAudit()
  @Mutation(() => Boolean)
  @UseGuards(GqlAuthGuard)
  async revokeAllOtherSessions(
    @Args('currentRefreshToken') currentRefreshToken: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<boolean> {
    await this.authService.revokeAllOtherSessions(user, currentRefreshToken, extractMeta(ctx));
    return true;
  }

  // ── Password change (ROV-96) ───────────────────────────

  @NoAudit()
  @Mutation(() => Boolean, {
    description:
      'Rotate the authenticated user password. Revokes ALL sessions (caller must re-login). Allowed even when must_change_password is set so first-login enforcement can complete.',
  })
  @UseGuards(GqlAuthGuard)
  @AllowWhenPasswordChangeRequired()
  @RateLimit('password')
  async changePassword(
    @Args() args: ChangePasswordArgs,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<boolean> {
    await this.authService.changePassword(
      user,
      args.currentPassword,
      args.newPassword,
      extractMeta(ctx),
    );
    return true;
  }

  @NoAudit()
  @Mutation(() => Boolean, {
    description:
      'Set a password without the current one. Only with the access token a sign-in code has just issued (before its first refresh); otherwise `SIGN_IN_CODE_REQUIRED`. Revokes ALL sessions (caller must sign in again).',
  })
  @UseGuards(GqlAuthGuard)
  @RateLimit('password')
  async setPassword(
    @Args('newPassword') newPassword: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<boolean> {
    await this.authService.setPassword(user, newPassword, extractMeta(ctx));
    return true;
  }

  @Query(() => String, {
    nullable: true,
    description: 'Saved language for the authenticated account across all portals.',
  })
  @UseGuards(GqlAuthGuard)
  async myPreferredLocale(@CurrentUser() user: AuthUser): Promise<string | null> {
    return this.authService.getPreferredLocale(user);
  }

  @Mutation(() => String, { nullable: true })
  @UseGuards(GqlAuthGuard)
  async updateMyPreferredLocale(
    @Args('input') input: UpdateLocaleInput,
    @CurrentUser() user: AuthUser,
  ): Promise<string | null> {
    return this.authService.updatePreferredLocale(user, input.locale ?? null);
  }

  @Query(() => FormHelpMode, {
    description:
      'Saved form help mode of the signed-in account across all portals; the default while impersonating.',
  })
  @UseGuards(GqlAuthGuard)
  async myFormHelpMode(@CurrentUser() user: AuthUser): Promise<FormHelpMode> {
    return this.authService.getFormHelpMode(user);
  }

  @Mutation(() => FormHelpMode, {
    description: 'Saves the form help mode of the signed-in account. Refused while impersonating.',
  })
  @UseGuards(GqlAuthGuard)
  async updateMyFormHelpMode(
    @Args('mode', { type: () => FormHelpMode }) mode: FormHelpMode,
    @CurrentUser() user: AuthUser,
  ): Promise<FormHelpMode> {
    return this.authService.updateFormHelpMode(user, mode);
  }

  // ── Me query ───────────────────────────────────────────

  @Query(() => UserType)
  @UseGuards(GqlAuthGuard)
  @AllowWhenPasswordChangeRequired()
  async me(@CurrentUser() user: AuthUser): Promise<UserType> {
    assertTenantContext(user);
    const dbUser = await this.authService.getOwnAccountName(user);
    const abilityRules = await this.authService.getAbilityRules(
      user.userId,
      user.scope,
      user.tenantId,
      user.membershipId,
      user.roleId,
    );
    const primaryNavSlugs = await this.authService.getPrimaryNavSlugs(user.roleId);

    return {
      id: user.userId,
      username: dbUser?.username ?? '',
      email: dbUser?.email ?? '',
      scope: user.scope,
      tenantId: user.tenantId,
      membershipId: user.membershipId,
      roleId: user.roleId,
      abilityRules,
      primaryNavSlugs,
    };
  }
}
