import { Field, Int, ObjectType } from '@nestjs/graphql';

@ObjectType('FeatureOffer', {
  description: 'What it costs an institute to unlock one paid feature.',
})
export class FeatureOfferModel {
  @Field({ description: 'Feature key from the catalogue, e.g. `examination.report_cards`.' })
  feature!: string;

  @Field(() => String, {
    nullable: true,
    description: 'Price in paise, as a string; null when the feature is sold only with a plan.',
  })
  amountPaise!: string | null;

  @Field(() => String, { nullable: true, description: 'ISO 4217 currency code, e.g. INR.' })
  currency!: string | null;

  @Field(() => String, {
    nullable: true,
    description:
      'Billing interval of the price (MONTHLY, QUARTERLY, …); null for a one-time price.',
  })
  interval!: string | null;

  @Field(() => Int, { nullable: true, description: 'Free days before the first charge.' })
  trialDays!: number | null;
}
