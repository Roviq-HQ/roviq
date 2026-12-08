import { Field, ID, ObjectType } from '@nestjs/graphql';
import { DateOnlyScalar, DateTimeScalar } from '@roviq/nestjs-graphql';
import { UserIdentifierType } from '../../../user-profile/user-profile-enums.ts';

@ObjectType({ description: 'An identity number the institute recorded for a student' })
export class StudentIdentifierModel {
  @Field(() => ID)
  id!: string;

  @Field(() => UserIdentifierType)
  type!: UserIdentifierType;

  @Field(() => String, {
    nullable: true,
    description:
      'Masked for Aadhaar and PAN; the full value of those is never returned. The number itself for other types.',
  })
  displayValue!: string | null;

  @Field({ description: 'Stored encrypted and shown masked' })
  isSensitive!: boolean;

  @Field()
  isVerified!: boolean;

  @Field(() => String, { nullable: true })
  issuingAuthority!: string | null;

  @Field(() => DateOnlyScalar, { nullable: true })
  validFrom!: string | null;

  @Field(() => DateOnlyScalar, { nullable: true })
  validTo!: string | null;

  @Field(() => DateTimeScalar)
  updatedAt!: Date;
}
