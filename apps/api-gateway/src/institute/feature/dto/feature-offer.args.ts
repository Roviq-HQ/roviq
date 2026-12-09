import { ArgsType, Field } from '@nestjs/graphql';
import { FEATURE_KEYS } from '@roviq/common-types';
import { IsIn } from 'class-validator';

@ArgsType()
export class FeatureOfferArgs {
  @Field({ description: 'Feature key from the catalogue, e.g. `examination.report_cards`.' })
  @IsIn(FEATURE_KEYS)
  feature!: string;
}
