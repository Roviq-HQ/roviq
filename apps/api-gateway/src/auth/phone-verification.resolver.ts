import { Args, Context, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import { NoAudit } from '@roviq/audit';
import { CurrentUser, InstituteScope } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { RateLimit } from '../common/rate-limit/rate-limit.decorator.ts';
import { OwnPhoneNumber } from './dto/own-phone-number.ts';
import { OwnCodeRequest } from './dto/sign-in-code.ts';
import { extractMeta, type GqlContext } from './gql-context.ts';
import { SignInCodeService } from './sign-in-code.service.ts';

/**
 * A person proves they hold one of their own mobile numbers with a code sent to its WhatsApp.
 * A verified number signs them in with a code even when they typed it themselves.
 */
@InstituteScope()
@Resolver()
export class PhoneVerificationResolver {
  constructor(private readonly signInCodes: SignInCodeService) {}

  @Query(() => [OwnPhoneNumber], {
    description:
      'Your own mobile numbers, the primary one first. Not available in an impersonation session.',
  })
  myPhoneNumbers(@CurrentUser() user: AuthUser): Promise<OwnPhoneNumber[]> {
    return this.signInCodes.listOwnPhones(user);
  }

  @NoAudit()
  @Mutation(() => OwnCodeRequest, {
    description:
      'Send a 6-digit code to the WhatsApp of one of your own mobile numbers, to verify it with `verifyPhoneNumber`. The same limits as `requestSignInCode`, counted together for the number. `PHONE_NUMBER_NOT_FOUND` for an id that is not one of your numbers; `PHONE_NUMBER_ALREADY_VERIFIED` when it is verified. Not available in an impersonation session.',
  })
  @RateLimit('oneTimeCode')
  requestPhoneVerificationCode(
    @Args('phoneNumberId', { type: () => ID }) phoneNumberId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<OwnCodeRequest> {
    return this.signInCodes.requestPhoneVerification(user, phoneNumberId);
  }

  @NoAudit()
  @Mutation(() => OwnPhoneNumber, {
    description:
      'Verify your mobile number with the code `requestPhoneVerificationCode` sent. Five guesses per code; `SIGN_IN_CODE_INVALID` for a wrong, expired or used code, or when the number changed after the code was sent. `PHONE_NUMBER_VERIFIED_ELSEWHERE` when another account has verified the number.',
  })
  @RateLimit('oneTimeCode')
  verifyPhoneNumber(
    @Args('phoneNumberId', { type: () => ID }) phoneNumberId: string,
    @Args('requestId') requestId: string,
    @Args('code') code: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<OwnPhoneNumber> {
    return this.signInCodes.verifyPhone(user, phoneNumberId, requestId, code, extractMeta(ctx));
  }
}
