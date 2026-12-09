import { Field, ID, Int, ObjectType } from '@nestjs/graphql';
import type { I18nContent } from '@roviq/database';
import { I18nTextScalar } from '@roviq/nestjs-graphql';
import { InstituteLoginResult } from './auth-payload.ts';

@ObjectType({
  description: 'The answer to a request for a sign-in code. The same for every number.',
})
export class SignInCodeRequest {
  @Field({ description: 'Pass it to `verifySignInCode` with the code.' })
  requestId!: string;

  @Field(() => Int, { description: 'Seconds until another code may be requested for this number.' })
  resendAfterSeconds!: number;

  @Field(() => Int, { description: 'Seconds the code stays valid.' })
  expiresInSeconds!: number;
}

@ObjectType({ description: 'The answer to a request for a code that proves a signed-in person.' })
export class OwnCodeRequest extends SignInCodeRequest {
  @Field({ description: 'The last four digits of the number the code went to.' })
  sentToLastDigits!: string;
}

@ObjectType()
export class SignInAccountInstitute {
  @Field(() => I18nTextScalar)
  name!: I18nContent;

  @Field(() => I18nTextScalar)
  roleName!: I18nContent;
}

@ObjectType({ description: 'One account the verified mobile number opens.' })
export class SignInAccount {
  @Field(() => ID)
  userId!: string;

  @Field(() => I18nTextScalar, { nullable: true })
  firstName!: I18nContent | null;

  @Field(() => I18nTextScalar, { nullable: true })
  lastName!: I18nContent | null;

  @Field(() => [SignInAccountInstitute])
  institutes!: SignInAccountInstitute[];
}

@ObjectType({
  description:
    'Either `login` (the number opens one account) or the accounts to choose from with a selection token.',
})
export class SignInCodeResult {
  @Field(() => InstituteLoginResult, { nullable: true })
  login?: InstituteLoginResult;

  @Field({ nullable: true })
  requiresAccountSelection?: boolean;

  @Field({
    nullable: true,
    description: 'Valid for 5 minutes and for one call of `selectSignInAccount`.',
  })
  selectionToken?: string;

  @Field(() => [SignInAccount], { nullable: true })
  accounts?: SignInAccount[];
}
