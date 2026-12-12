import { ArgsType, Field, ID, InputType, Int } from '@nestjs/graphql';
import { AuditMask } from '@roviq/audit';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

const E164 = /^\+[1-9]\d{6,14}$/;
/** The provider's ids are digits. */
const PROVIDER_ACCOUNT_ID = /^\d{1,32}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const TOKEN_MAX_LENGTH = 4096;
/** The database CHECK `chk_messaging_senders_rate` holds the same bounds. */
const MESSAGES_PER_SECOND = { min: 1, max: 1000 } as const;

@InputType({ description: "Registers the platform's sender, or one institute's own." })
export class RegisterMessagingSenderInput {
  @Field(() => ID, {
    nullable: true,
    description:
      "The institute whose own sender this is. Absent or null registers the platform's sender.",
  })
  @IsOptional()
  @IsUUID()
  tenantId?: string | null;

  @Field({ description: "The provider's id of the number." })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  providerNumberId!: string;

  @Field(() => String, {
    nullable: true,
    description:
      "The provider's id of the account the number belongs to, digits. Absent or null: the provider is asked which account the number belongs to. Given: the number must be one of that account's (MESSAGING_NUMBER_NOT_IN_ACCOUNT otherwise). WhatsApp templates are registered per account; the token must be allowed to manage them.",
  })
  @IsOptional()
  @Matches(PROVIDER_ACCOUNT_ID, { message: 'providerAccountId must be the provider account id' })
  providerAccountId?: string | null;

  @Field(() => String, {
    nullable: true,
    description:
      'The number as people see it: E.164 with a leading +, e.g. +919876543210. Absent or null: the number the provider shows for the number id. Given: it must be that number (VALIDATION_FAILED otherwise).',
  })
  @IsOptional()
  @Matches(E164, { message: 'displayNumber must be E.164 with a leading +' })
  displayNumber?: string | null;

  @Field({ description: 'Provider access token. Stored encrypted; never returned or logged.' })
  @IsString()
  @MinLength(1)
  @MaxLength(TOKEN_MAX_LENGTH)
  @AuditMask()
  accessToken!: string;

  @Field(() => Int, {
    nullable: true,
    description:
      "Messages the sender may send in any 24 hours (at least 1). Absent or null: the provider's messaging limit for the number, or 250 when the provider does not say.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  dailyCap?: number | null;

  @Field(() => Int, {
    nullable: true,
    description:
      "Only on the platform's sender: what one institute may use of dailyCap (at least 1). Refused on an institute's sender.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  instituteDailyCap?: number | null;
}

@InputType({ description: 'Fields to change on a sender; an absent field is left as it is.' })
export class UpdateMessagingSenderInput {
  @Field({ nullable: true, description: 'E.164 with a leading +.' })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(E164, { message: 'displayNumber must be E.164 with a leading +' })
  displayNumber?: string;

  @Field({
    nullable: true,
    description:
      'The provider account the number belongs to, for a sender registered without one. Its templates are synced afterwards.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(PROVIDER_ACCOUNT_ID, { message: 'providerAccountId must be the provider account id' })
  providerAccountId?: string;

  @Field(() => Int, { nullable: true, description: 'At least 1.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  dailyCap?: number;

  @Field(() => Int, {
    nullable: true,
    description:
      "Only on the platform's sender: at least 1, or null to remove the share limit. Refused on an institute's sender.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  instituteDailyCap?: number | null;

  @Field(() => Int, {
    nullable: true,
    description:
      "Messages per second the sender may hand the provider, 1 to 1000. Set it to the provider's limit for the number.",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(MESSAGES_PER_SECOND.min)
  @Max(MESSAGES_PER_SECOND.max)
  messagesPerSecond?: number;
}

@ArgsType()
export class RotateMessagingSenderTokenArgs {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field({
    description: 'The new provider access token. Stored encrypted; never returned or logged.',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(TOKEN_MAX_LENGTH)
  @AuditMask()
  accessToken!: string;
}

@InputType({
  description:
    "Finds the WhatsApp numbers an access token may send from, for registering a sender. The token is used for the provider's answer and not stored.",
})
export class FindMessagingSenderNumbersInput {
  @Field({ description: 'Provider access token. Never stored, returned or logged.' })
  @IsString()
  @MinLength(1)
  @MaxLength(TOKEN_MAX_LENGTH)
  @AuditMask()
  accessToken!: string;

  @Field(() => String, {
    nullable: true,
    description:
      "The provider's WhatsApp account id, digits. An alternative to providerNumberId when the answer was MESSAGING_ACCOUNT_ID_NEEDED; it wins when both are given.",
  })
  @IsOptional()
  @Matches(PROVIDER_ACCOUNT_ID, { message: 'providerAccountId must be the provider account id' })
  providerAccountId?: string | null;

  @Field(() => String, {
    nullable: true,
    description:
      "The provider's id of one phone number, digits. Give it when the answer was MESSAGING_ACCOUNT_ID_NEEDED: the provider is asked which account the number belongs to, and that account's numbers are returned. MESSAGING_NUMBER_NOT_FOUND: not a WhatsApp number the token can see.",
  })
  @IsOptional()
  @Matches(PROVIDER_ACCOUNT_ID, { message: 'providerNumberId must be the provider number id' })
  providerNumberId?: string | null;
}

@ArgsType()
export class UsageMonthArgs {
  @Field({ description: 'Calendar month as YYYY-MM, in India time (Asia/Kolkata).' })
  @Matches(MONTH, { message: 'month must be YYYY-MM' })
  month!: string;
}
