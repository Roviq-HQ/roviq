import { Field, ID, InputType, Int } from '@nestjs/graphql';
import { AdmissionApplicationStatus } from '@roviq/common-types';
import { IsBoolean, IsEnum, IsInt, IsObject, IsOptional, IsString, IsUUID } from 'class-validator';
import { GraphQLJSON } from 'graphql-type-json';

@InputType({ description: 'Input for creating an admission application (ROV-159)' })
export class CreateApplicationInput {
  @Field(() => ID, {
    nullable: true,
    description: 'Source enquiry ID (null for direct applications)',
  })
  @IsOptional()
  @IsUUID()
  enquiryId?: string;

  @Field(() => ID)
  @IsUUID()
  academicYearId!: string;

  @Field(() => ID)
  @IsUUID()
  standardId!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  sectionId?: string;

  @Field(() => GraphQLJSON, { description: 'Institute-specific admission form data' })
  @IsObject()
  formData!: Record<string, unknown>;

  @Field({
    nullable: true,
    description:
      'Whether this is an RTE (Right to Education Act) admission — triggers RTE-specific fee waiver and reporting.',
  })
  @IsOptional()
  @IsBoolean()
  isRteApplication?: boolean;
}

@InputType({ description: 'Input for updating an application status (ROV-159)' })
export class UpdateApplicationInput {
  @Field(() => AdmissionApplicationStatus, {
    description: 'New status (validated by state machine)',
  })
  @IsEnum(AdmissionApplicationStatus)
  status!: AdmissionApplicationStatus;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  sectionId?: string;

  @Field(() => GraphQLJSON, { nullable: true, description: 'Updated form data (partial merge)' })
  @IsOptional()
  @IsObject()
  formData?: Record<string, unknown>;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  testScore?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  interviewScore?: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  meritRank?: number;

  // The service checks the date, so every bad one answers OFFER_DEADLINE_INVALID.
  @Field({
    nullable: true,
    description:
      'Last day the offer can be accepted (YYYY-MM-DD, institute timezone, today to 180 days ahead). Required when status is OFFER_MADE; refused with any other status.',
  })
  @IsOptional()
  @IsString()
  offerAcceptBy?: string;
}
