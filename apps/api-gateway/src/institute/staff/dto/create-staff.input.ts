import { Field, ID, InputType } from '@nestjs/graphql';
import { EmploymentType, Gender, SocialCategory } from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';
import { I18nTextScalar } from '@roviq/nestjs-graphql';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

// Validator `message:` strings below are hardcoded English pending
// backend i18n (ROV-222). Once that lands, swap each to
// `i18nValidationMessage('validation.staff.*')`.
//
// Every property carries a class-validator decorator because the global
// ValidationPipe runs with `forbidNonWhitelisted: true` — undecorated
// properties are rejected at runtime as "property should not exist".

@InputType({ description: 'Input for creating a new staff member' })
export class CreateStaffInput {
  @Field(() => I18nTextScalar, { description: 'First name of the staff member' })
  @IsObject()
  firstName!: I18nContent;

  @Field(() => I18nTextScalar, { nullable: true })
  @IsOptional()
  @IsObject()
  lastName?: I18nContent;

  @Field(() => ID, {
    description: 'The role of the new member: one of `assignableStaffRoles`.',
  })
  @IsUUID()
  roleId!: string;

  @Field(() => Gender, { nullable: true })
  @IsOptional()
  @IsEnum(Gender, { message: 'gender must be one of: MALE, FEMALE, OTHER' })
  gender?: Gender;

  @Field(() => String, { nullable: true, description: 'Date of birth (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString({}, { message: 'dateOfBirth must be a valid ISO 8601 date string' })
  dateOfBirth?: string;

  @Field(() => String, { nullable: true, description: 'Email address' })
  @IsOptional()
  @IsEmail({}, { message: 'email must be a valid email address' })
  email?: string;

  @Field(() => String, { nullable: true, description: '10-digit Indian mobile number' })
  @IsOptional()
  @Matches(/^[6-9]\d{9}$/, {
    message: 'phone must be a 10-digit Indian mobile starting with 6-9',
  })
  phone?: string;

  @Field(() => String, {
    nullable: true,
    description:
      "The institute's own employee ID, up to 30 characters. Unique among current staff of the institute (EMPLOYEE_ID_DUPLICATE); when omitted the next number of the institute's employee ID series is used.",
  })
  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: 'employeeId must not be blank' })
  @MaxLength(30)
  employeeId?: string;

  @Field(() => SocialCategory, {
    nullable: true,
    description: 'Social category, printed in UDISE+ and board staff reports',
  })
  @IsOptional()
  @IsEnum(SocialCategory)
  socialCategory?: SocialCategory;

  @Field(() => String, {
    nullable: true,
    description: 'Job title (e.g., PGT Physics, TGT Mathematics)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  designation?: string;

  @Field(() => String, {
    nullable: true,
    description: 'Department (e.g., Science, Commerce, Administration)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  department?: string;

  @Field(() => String, { nullable: true, description: 'Date of joining (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString({}, { message: 'dateOfJoining must be a valid ISO 8601 date string' })
  dateOfJoining?: string;

  @Field(() => EmploymentType, { nullable: true })
  @IsOptional()
  @IsEnum(EmploymentType)
  employmentType?: EmploymentType;

  @Field(() => String, {
    nullable: true,
    description: 'Subject specialization (coaching-specific)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  specialization?: string;
}
