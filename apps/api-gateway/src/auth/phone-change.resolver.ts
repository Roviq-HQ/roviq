import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import { NoAudit } from '@roviq/audit';
import { CurrentUser, InstituteScope } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { RateLimit } from '../common/rate-limit/rate-limit.decorator.ts';
import { OwnPhoneNumber } from './dto/own-phone-number.ts';
import { OwnCodeRequest } from './dto/sign-in-code.ts';
import { extractMeta, type GqlContext } from './gql-context.ts';
import { SignInCodeService } from './sign-in-code.service.ts';

/**
 * A person changes their own mobile number only by typing back a code sent to the new number's
 * WhatsApp. The saved number is then verified, so it signs them in with a code.
 */
@InstituteScope()
@Resolver()
export class PhoneChangeResolver {
  constructor(private readonly signInCodes: SignInCodeService) {}

  @Query(() => OwnPhoneNumber, {
    nullable: true,
    description:
      'Your primary mobile number; null when there is none. Not available in an impersonation session.',
  })
  myPhoneNumber(@CurrentUser() user: AuthUser): Promise<OwnPhoneNumber | null> {
    return this.signInCodes.ownPrimaryPhone(user);
  }

  @NoAudit()
  @Mutation(() => OwnCodeRequest, {
    description:
      'Send a 6-digit code to the WhatsApp of the mobile number you want as yours. Nothing changes until `confirmPhoneChange` gets the code back. Sending your saved, unverified number verifies it. The same limits as `requestSignInCode`, counted together for the number. `MOBILE_NUMBER_INVALID` for a text that is not an Indian mobile number; `PHONE_NUMBER_ALREADY_VERIFIED` when it is your saved number and verified. Not available in an impersonation session.',
  })
  @RateLimit('oneTimeCode')
  requestPhoneChangeCode(
    @Args('mobileNumber') mobileNumber: string,
    @CurrentUser() user: AuthUser,
  ): Promise<OwnCodeRequest> {
    return this.signInCodes.requestPhoneChange(user, mobileNumber);
  }

  @NoAudit()
  @Mutation(() => OwnPhoneNumber, {
    description:
      'Save the number `requestPhoneChangeCode` sent a code to as your primary number, verified. Five guesses per code; `SIGN_IN_CODE_INVALID` for a wrong, expired or used code. `PHONE_NUMBER_VERIFIED_ELSEWHERE` when another account has verified the number; nothing changes then. Not available in an impersonation session.',
  })
  @RateLimit('oneTimeCode')
  confirmPhoneChange(
    @Args('requestId') requestId: string,
    @Args('code') code: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<OwnPhoneNumber> {
    return this.signInCodes.confirmPhoneChange(user, requestId, code, extractMeta(ctx));
  }
}
