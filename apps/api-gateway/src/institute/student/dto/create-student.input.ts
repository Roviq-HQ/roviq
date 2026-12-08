import { Field, ID, InputType, PickType } from '@nestjs/graphql';
import {
  AdmissionType,
  CAPACITY_OVERRIDE_REASON_MAX,
  Gender,
  GuardianRelationship,
  MinorityType,
  SocialCategory,
} from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';
import { I18nTextScalar } from '@roviq/nestjs-graphql';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CreateGuardianInput } from '../../guardian/dto/create-guardian.input.ts';
import { OVERRIDE_REASON_DESCRIPTION } from './enroll-student.input.ts';

@InputType({ description: 'A new guardian, saved together with the student.' })
export class NewStudentGuardianInput extends PickType(CreateGuardianInput, [
  'firstName',
  'lastName',
  'gender',
  'phone',
  'email',
  'occupation',
  'organization',
  'educationLevel',
] as const) {}

@InputType({
  description:
    'The guardian a student is created with: exactly one of `guardianProfileId` and `newGuardian`.',
})
export class CreateStudentGuardianInput {
  @Field(() => ID, {
    nullable: true,
    description: 'A guardian already in this institute, for example the parent of a sibling.',
  })
  @IsOptional()
  @IsUUID()
  guardianProfileId?: string;

  @Field(() => NewStudentGuardianInput, {
    nullable: true,
    description:
      'A new guardian. Their sign-in details are sent, as `createGuardian` does, to the email or phone given.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => NewStudentGuardianInput)
  newGuardian?: NewStudentGuardianInput;

  @Field(() => GuardianRelationship)
  @IsEnum(GuardianRelationship)
  relationship!: GuardianRelationship;

  @Field(() => Boolean, {
    nullable: true,
    defaultValue: true,
    description: 'Whether this guardian is the student’s primary contact. Default true.',
  })
  @IsOptional()
  @IsBoolean()
  isPrimaryContact?: boolean;
}

@InputType({ description: 'Input for creating a new student (ROV-154)' })
export class CreateStudentInput {
  // ── Personal (→ tenant_user_profiles) ───────────────────
  @Field(() => I18nTextScalar)
  @IsObject()
  firstName!: I18nContent;

  @Field(() => I18nTextScalar, { nullable: true })
  @IsObject()
  @IsOptional()
  lastName?: I18nContent;

  @Field(() => Gender, { nullable: true })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @Field({ nullable: true })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  religion?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^(A|B|AB|O)[+-]$/, { message: 'Invalid blood group' })
  bloodGroup?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  motherTongue?: string;

  // ── Phone (optional) ────────────────────────────────────
  @Field({ nullable: true, description: '10-digit Indian mobile number (without +91)' })
  @IsOptional()
  @IsString()
  @Matches(/^[6-9]\d{9}$/, { message: 'Invalid Indian mobile number' })
  phone?: string;

  // ── Admission (→ student_profiles) ──────────────────────
  @Field(() => ID, { description: 'Standard (grade) for initial enrollment' })
  @IsUUID()
  standardId!: string;

  @Field(() => ID, { description: 'Section for initial enrollment' })
  @IsUUID()
  sectionId!: string;

  @Field({ nullable: true, description: OVERRIDE_REASON_DESCRIPTION })
  @IsOptional()
  @IsString()
  @MaxLength(CAPACITY_OVERRIDE_REASON_MAX)
  overrideReason?: string;

  @Field(() => ID, { description: 'Academic year for enrollment' })
  @IsUUID()
  academicYearId!: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsDateString()
  admissionDate?: string;

  @Field(() => AdmissionType, { nullable: true })
  @IsOptional()
  @IsEnum(AdmissionType)
  admissionType?: AdmissionType;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  admissionClass?: string;

  // ── Regulatory ──────────────────────────────────────────
  @Field(() => SocialCategory, { nullable: true })
  @IsOptional()
  @IsEnum(SocialCategory)
  socialCategory?: SocialCategory;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  caste?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  isMinority?: boolean;

  @Field(() => MinorityType, { nullable: true })
  @IsOptional()
  @IsEnum(MinorityType)
  minorityType?: MinorityType;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  isBpl?: boolean;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  isCwsn?: boolean;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  cwsnType?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  isRteAdmitted?: boolean;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  rteCertificate?: string;

  // ── Previous institute ─────────────────────────────────────
  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  previousSchoolName?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  previousSchoolBoard?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  previousSchoolUdise?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  incomingTcNumber?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsDateString()
  incomingTcDate?: string;

  // ── Guardian ───────────────────────────────────────────────
  @Field(() => CreateStudentGuardianInput, {
    nullable: true,
    description:
      'The student’s guardian, saved with the student or not at all. Needs `create Guardian`.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateStudentGuardianInput)
  guardian?: CreateStudentGuardianInput;
}
