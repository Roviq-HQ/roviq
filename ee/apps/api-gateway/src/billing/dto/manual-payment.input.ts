import { Field, ID, InputType } from '@nestjs/graphql';
import { PaymentMethod } from '@roviq/ee-billing-types';
import { Allow, IsDateString, IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';
import { GraphQLBigInt } from 'graphql-scalars';

@InputType()
export class ManualPaymentInput {
  @Field(() => PaymentMethod)
  @IsEnum(PaymentMethod)
  method!: PaymentMethod;

  @Field(() => GraphQLBigInt)
  @Allow()
  amountPaise!: bigint;

  @Field({ nullable: true })
  @IsString()
  @IsOptional()
  receiptNumber?: string;

  @Field({ nullable: true })
  @IsString()
  @IsOptional()
  notes?: string;

  /** When cash was physically collected — may differ from recording date (method=CASH only) */
  @Field({ nullable: true })
  @IsDateString()
  @IsOptional()
  collectionDate?: string;

  @Field(() => ID, {
    nullable: true,
    description:
      'Active reseller team member (membership id) who took the cash. Only with method CASH; defaults to the person recording the payment.',
  })
  @IsUUID()
  @IsOptional()
  collectedById?: string;
}
