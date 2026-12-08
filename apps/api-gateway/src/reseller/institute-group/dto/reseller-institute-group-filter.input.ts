import { Field, InputType } from '@nestjs/graphql';
import { IsBoolean, IsOptional } from 'class-validator';
import { InstituteGroupFilterInput } from '../../../institute/institute-group/dto/institute-group-filter.input.ts';

@InputType({ description: 'Filters for listing the institute groups a reseller can see.' })
export class ResellerInstituteGroupFilterInput extends InstituteGroupFilterInput {
  @Field(() => Boolean, {
    nullable: true,
    description:
      'True: only groups the reseller owns, the ones its institutes can be put into. Default: also platform groups that hold one of its institutes.',
  })
  @IsBoolean()
  @IsOptional()
  ownedOnly?: boolean;
}
