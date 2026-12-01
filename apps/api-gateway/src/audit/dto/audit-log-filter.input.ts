import { Field, ID, InputType } from '@nestjs/graphql';
import { AUTH_SCOPE_VALUES } from '@roviq/common-types';
import { DateTimeScalar } from '@roviq/nestjs-graphql';
import { IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/** Scopes an impersonator can act from — used by the impersonatorScope audit filter. */
export const IMPERSONATOR_SCOPES = ['platform', 'reseller', 'institute'] as const;

@InputType({ description: 'Inclusive date range for filtering audit log entries.' })
export class DateRangeInput {
  @Field(() => DateTimeScalar, { description: 'Start of the range (inclusive).' })
  from!: Date;

  @Field(() => DateTimeScalar, { description: 'End of the range (inclusive).' })
  to!: Date;
}

@InputType({
  description: 'Filter criteria for the audit log. All fields are optional and combine with AND.',
})
export class AuditLogFilterInput {
  @Field(() => ID, {
    nullable: true,
    description:
      'Filter by institute (tenant). Platform scope: its own entries and the platform and reseller actions about it. Reseller scope: its own entries while it belongs to the caller’s reseller, and that reseller’s own actions about it. Ignored in institute scope, where the caller’s own institute is always the filter.',
  })
  @IsOptional()
  @IsUUID()
  tenantId?: string;

  @Field(() => ID, {
    nullable: true,
    description:
      "Filter to one reseller's activity: its own staff's actions, actions inside its current institutes, and platform actions on the reseller itself.",
  })
  @IsOptional()
  @IsUUID()
  resellerId?: string;

  @Field(() => String, {
    nullable: true,
    description: 'Filter by entity type, e.g. "Student", "Staff", "Section".',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  entityType?: string;

  @Field(() => String, {
    nullable: true,
    description: 'Filter by the specific entity UUIDv7 that was mutated.',
  })
  @IsOptional()
  @IsUUID()
  entityId?: string;

  @Field(() => String, {
    nullable: true,
    description: 'Filter by the user who performed the action.',
  })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @Field(() => [String], {
    nullable: true,
    description: 'Filter by one or more action types, e.g. ["CREATE", "UPDATE", "DELETE"].',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  actionTypes?: string[];

  @Field(() => String, {
    nullable: true,
    description: 'Filter by correlation ID to trace all changes in a single request.',
  })
  @IsOptional()
  @IsUUID()
  correlationId?: string;

  @Field(() => DateRangeInput, {
    nullable: true,
    description: 'Restrict results to audit events within this date/time range.',
  })
  @IsOptional()
  dateRange?: DateRangeInput;

  @Field(() => String, {
    nullable: true,
    description:
      'Filter by synthetic-context origin (e.g. "workflow:tc-issuance", "consumer:billing-event"). Only set for rows written by the synthetic-user actor.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  syntheticOrigin?: string;

  @Field(() => [String], {
    nullable: true,
    description: 'Filter by the scope the action was performed in (platform, reseller, institute).',
  })
  @IsOptional()
  @IsArray()
  @IsIn(AUTH_SCOPE_VALUES, { each: true })
  scopes?: string[];

  @Field(() => Boolean, {
    nullable: true,
    description: 'When true, return only entries performed during an impersonation session.',
  })
  @IsOptional()
  @IsBoolean()
  impersonatedOnly?: boolean;

  @Field(() => [String], {
    nullable: true,
    description:
      "Filter impersonated entries by the impersonator's originating scope (platform, reseller, institute).",
  })
  @IsOptional()
  @IsArray()
  @IsIn(IMPERSONATOR_SCOPES, { each: true })
  impersonatorScope?: string[];

  @Field(() => ID, {
    nullable: true,
    description: 'Return only entries recorded during this impersonation session.',
  })
  @IsOptional()
  @IsUUID()
  impersonationSessionId?: string;
}
