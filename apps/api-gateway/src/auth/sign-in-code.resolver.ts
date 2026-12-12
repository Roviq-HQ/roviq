import { UseGuards } from '@nestjs/common';
import { Args, Context, ID, Mutation, Resolver } from '@nestjs/graphql';
import { NoAudit } from '@roviq/audit';
import { assertTenantContext, CurrentUser, GqlAuthGuard } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { RateLimit } from '../common/rate-limit/rate-limit.decorator.ts';
import { InstituteLoginResult } from './dto/auth-payload.ts';
import { OwnCodeRequest, SignInCodeRequest, SignInCodeResult } from './dto/sign-in-code.ts';
import { extractMeta, type GqlContext } from './gql-context.ts';
import { SignInCodeService } from './sign-in-code.service.ts';

/**
 * Sign-in before any session exists: the first three mutations take no token. The last two are
 * for a signed-in person who proves themselves again with a code.
 */
@Resolver()
export class SignInCodeResolver {
  constructor(private readonly signInCodes: SignInCodeService) {}

  @NoAudit()
  @Mutation(() => SignInCodeRequest, {
    description:
      'Send a 6-digit sign-in code to the WhatsApp of an Indian mobile number, and the same code to the e-mail of its account when the number opens one account whose e-mail is verified. Valid for 10 minutes; another can be requested after 30 seconds, at most 5 a day. The answer is the same whether or not an account carries the number.',
  })
  @RateLimit('oneTimeCode')
  requestSignInCode(@Args('mobileNumber') mobileNumber: string): Promise<SignInCodeRequest> {
    return this.signInCodes.request(mobileNumber);
  }

  @NoAudit()
  @Mutation(() => SignInCodeResult, {
    description:
      'Check the code sent by `requestSignInCode`. Signs in to the institute portal when the number opens one account; lists the accounts when it opens several. Five guesses per code.',
  })
  @RateLimit('oneTimeCode')
  verifySignInCode(
    @Args('requestId') requestId: string,
    @Args('code') code: string,
    @Context() ctx: GqlContext,
  ): Promise<SignInCodeResult> {
    return this.signInCodes.verify(requestId, code, extractMeta(ctx));
  }

  @NoAudit()
  @Mutation(() => InstituteLoginResult, {
    description: 'Sign in to one of the accounts `verifySignInCode` listed.',
  })
  @RateLimit('signIn')
  selectSignInAccount(
    @Args('selectionToken') selectionToken: string,
    @Args('userId', { type: () => ID }) userId: string,
    @Context() ctx: GqlContext,
  ): Promise<InstituteLoginResult> {
    return this.signInCodes.selectAccount(selectionToken, userId, extractMeta(ctx));
  }

  @NoAudit()
  @Mutation(() => OwnCodeRequest, {
    description:
      'Send a 6-digit code to the WhatsApp of your own mobile number, to set a password with `setPasswordWithCode`. The same limits as `requestSignInCode`. `SIGN_IN_CODE_NO_NUMBER` when no number on the account can receive a code. Not available in an impersonation session.',
  })
  @UseGuards(GqlAuthGuard)
  @RateLimit('oneTimeCode')
  requestSetPasswordCode(@CurrentUser() user: AuthUser): Promise<OwnCodeRequest> {
    assertTenantContext(user);
    return this.signInCodes.requestForPassword(user);
  }

  @NoAudit()
  @Mutation(() => Boolean, {
    description:
      'Set a password without the current one, with the code `requestSetPasswordCode` sent. Five guesses per code; `SIGN_IN_CODE_INVALID` for a wrong, expired or used code. A password that fails the rules is `VALIDATION_FAILED` and does not spend the code. Revokes ALL sessions (caller must sign in again).',
  })
  @UseGuards(GqlAuthGuard)
  @RateLimit('password')
  async setPasswordWithCode(
    @Args('requestId') requestId: string,
    @Args('code') code: string,
    @Args('newPassword') newPassword: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<boolean> {
    assertTenantContext(user);
    await this.signInCodes.setPasswordWithCode(
      user,
      requestId,
      code,
      newPassword,
      extractMeta(ctx),
    );
    return true;
  }
}
