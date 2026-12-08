import { Field, ID, ObjectType } from '@nestjs/graphql';
import { DateTimeScalar } from '@roviq/nestjs-graphql';
import { ConsentPurpose, ConsentVerificationMethod } from '../dto/consent.enums.ts';

@ObjectType({ description: 'DPDP Act 2023 verifiable parental consent record (append-only)' })
export class ConsentRecordModel {
  @Field(() => ID)
  id!: string;

  @Field(() => ConsentPurpose)
  purpose!: ConsentPurpose;

  @Field({ description: 'true = consent granted, false = consent withdrawn' })
  isGranted!: boolean;

  @Field(() => DateTimeScalar, {
    nullable: true,
    description: 'Timestamp when consent was granted (null for withdrawals)',
  })
  grantedAt?: Date | null;

  @Field(() => DateTimeScalar, {
    nullable: true,
    description: 'Timestamp when consent was withdrawn (null for grants)',
  })
  withdrawnAt?: Date | null;

  @Field(() => ConsentVerificationMethod, { nullable: true })
  verificationMethod?: ConsentVerificationMethod | null;

  @Field(() => ID, {
    description:
      'The privacy notice shown for the grant; a withdrawal keeps the notice of the grant',
  })
  privacyNoticeId!: string;

  @Field(() => DateTimeScalar, { description: 'When this consent record was created' })
  createdAt!: Date;
}
