import { Field, ID, InputType } from '@nestjs/graphql';
import { DataErasureStatus } from '@roviq/common-types';
import { IsBoolean, IsEnum, IsOptional, IsUUID } from 'class-validator';

@InputType()
export class DataErasureFilterInput {
  @Field(() => DataErasureStatus, { nullable: true })
  @IsOptional()
  @IsEnum(DataErasureStatus)
  status?: DataErasureStatus | null;

  @Field(() => Boolean, {
    nullable: true,
    description: 'true: only requests that are not finished by their due time',
  })
  @IsOptional()
  @IsBoolean()
  overdue?: boolean | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  studentProfileId?: string | null;
}
