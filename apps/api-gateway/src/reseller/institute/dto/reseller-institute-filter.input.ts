import { Field, ID, InputType } from '@nestjs/graphql';
import { IndianState } from '@roviq/common-types';
import { IsBoolean, IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { InstituteFilterInput } from '../../../institute/management/dto/institute-filter.input.ts';

@InputType({ description: "Filter and pagination input for listing the reseller's institutes." })
export class ResellerInstituteFilterInput extends InstituteFilterInput {
  @Field(() => ID, {
    nullable: true,
    description:
      'Institutes in this group. A group with none of the reseller’s institutes lists nothing.',
  })
  @IsUUID()
  @IsOptional()
  groupId?: string;

  @Field(() => Boolean, {
    nullable: true,
    description: 'True: only institutes that are in no group. Not together with `groupId`.',
  })
  @IsBoolean()
  @IsOptional()
  ungrouped?: boolean;

  @Field(() => IndianState, { nullable: true, description: 'State of the institute address.' })
  @IsEnum(IndianState)
  @IsOptional()
  state?: IndianState;

  @Field(() => String, {
    nullable: true,
    description: 'District of the institute address, any part of its name in any letter case.',
  })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  district?: string;
}
