import { ArgsType, Field, ID } from '@nestjs/graphql';
import { INSTITUTE_REJECTION_REASON } from '@roviq/common-types';
import { Transform } from 'class-transformer';
import { IsString, IsUUID, Length } from 'class-validator';

@ArgsType()
export class AdminRejectInstituteArgs {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field({
    description: `Shown to the reseller that asked for the institute. ${INSTITUTE_REJECTION_REASON.min} to ${INSTITUTE_REJECTION_REASON.max} characters; spaces around it are dropped.`,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(INSTITUTE_REJECTION_REASON.min, INSTITUTE_REJECTION_REASON.max)
  reason!: string;
}
