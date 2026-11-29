import { Field, ID, Int, ObjectType } from '@nestjs/graphql';
import { DateTimeScalar } from '@roviq/nestjs-graphql';

@ObjectType({ description: 'The privacy notice in one language' })
export class PrivacyNoticeTextModel {
  @Field(() => ID, { description: 'What `grantConsent` takes as `privacyNoticeId`' })
  id!: string;

  @Field({ description: "'en' or 'hi'" })
  language!: string;

  @Field({ description: 'Plain text with line breaks; never HTML' })
  content!: string;
}

@ObjectType({ description: 'The version of the privacy notice that is in force' })
export class ActivePrivacyNoticeModel {
  @Field(() => Int)
  version!: number;

  @Field(() => DateTimeScalar)
  publishedAt!: Date;

  @Field(() => [PrivacyNoticeTextModel], { description: 'English always, Hindi when published' })
  texts!: PrivacyNoticeTextModel[];
}

@ObjectType({ description: 'One version in the history of the privacy notice' })
export class PrivacyNoticeVersionModel {
  @Field(() => Int, {
    description:
      'Starts at 1. Version 0 stands for consent recorded before notices could be published.',
  })
  version!: number;

  @Field()
  isActive!: boolean;

  @Field(() => DateTimeScalar, { nullable: true, description: 'Null for version 0' })
  publishedAt?: Date | null;

  @Field(() => [String], { description: 'Languages the version was published in' })
  languages!: string[];

  @Field(() => Int, { description: 'Consent records that name this version, withdrawals included' })
  consentCount!: number;

  @Field(() => Int, { description: 'Guardians who gave at least one consent under this version' })
  guardianCount!: number;
}
