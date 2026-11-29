import { Field, InputType } from '@nestjs/graphql';
import { GrievanceStatus } from '@roviq/common-types';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';

@InputType()
export class GrievanceFilterInput {
  @Field(() => GrievanceStatus, { nullable: true })
  @IsOptional()
  @IsEnum(GrievanceStatus)
  status?: GrievanceStatus | null;

  @Field(() => Boolean, {
    nullable: true,
    description: 'true: only grievances not answered by their due time',
  })
  @IsOptional()
  @IsBoolean()
  overdue?: boolean | null;
}
