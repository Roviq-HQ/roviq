import { Args, Context, ID, Mutation, Resolver } from '@nestjs/graphql';
import { NoAudit } from '@roviq/audit';
import { RateLimit } from '../common/rate-limit/rate-limit.decorator.ts';
import { InstituteLoginResult } from './dto/auth-payload.ts';
import { SignInCodeRequest, SignInCodeResult } from './dto/sign-in-code.ts';
import { extractMeta, type GqlContext } from './gql-context.ts';
import { SignInCodeService } from './sign-in-code.service.ts';

/** Sign-in before any session exists: these mutations take no token. */
@Resolver()
export class SignInCodeResolver {
  constructor(private readonly signInCodes: SignInCodeService) {}

  @NoAudit()
  @Mutation(() => SignInCodeRequest, {
    description:
      'Send a 6-digit sign-in code to the WhatsApp of an Indian mobile number. Valid for 10 minutes; another can be requested after 30 seconds, at most 5 a day. The answer is the same whether or not an account carries the number.',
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
}
