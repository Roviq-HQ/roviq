import { Field, Float, InputType } from '@nestjs/graphql';
import { AttendanceType, TcClearanceDepartment } from '@roviq/common-types';
import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import { GraphQLJSON } from 'graphql-type-json';

/** The config query returns PostgreSQL's `HH:mm:ss`, so a form sending it back unchanged is valid. */
const TIME_OF_DAY = /^\d{2}:\d{2}(:\d{2})?$/;

@InputType({ description: 'A named shift period, e.g. "Morning 8:00–12:30".' })
export class ShiftConfigInput {
  @Field({ description: 'Human-readable shift label, e.g. "Morning Shift" or "Evening Shift".' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @Field({ description: 'HH:mm format' })
  @IsString()
  @Matches(/^\d{2}:\d{2}$/, { message: 'start must be HH:mm' })
  start!: string;

  @Field({ description: 'HH:mm format' })
  @IsString()
  @Matches(/^\d{2}:\d{2}$/, { message: 'end must be HH:mm' })
  end!: string;
}

@InputType({ description: 'Term/semester period within an academic year' })
export class TermConfigInput {
  @Field({ description: 'Display label (e.g. "Term 1", "Semester 2")' })
  @IsString()
  @IsNotEmpty()
  label!: string;

  @Field({ description: 'ISO date YYYY-MM-DD' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate must be YYYY-MM-DD' })
  startDate!: string;

  @Field({ description: 'ISO date YYYY-MM-DD' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'endDate must be YYYY-MM-DD' })
  endDate!: string;
}

@InputType({ description: 'CBSE/board section size constraints' })
export class SectionStrengthNormsInput {
  @Field(() => Float, { description: 'Ideal students per section (e.g. 40 for CBSE)' })
  @IsNumber()
  @Min(1)
  optimal!: number;

  @Field(() => Float, {
    description:
      'Students a section holds before one more needs a reason (and exemptions to be allowed)',
  })
  @IsNumber()
  @Min(1)
  hardMax!: number;

  @Field({
    description:
      'Whether a section at its hard maximum takes one more student when the person placing them gives a reason',
  })
  @IsBoolean()
  exemptionAllowed!: boolean;
}

@InputType({
  description:
    'Fields that can be updated on the institute configuration. All fields are optional.',
})
export class UpdateInstituteConfigInput {
  @Field(() => AttendanceType, {
    nullable: true,
    description:
      'How attendance is recorded — once per day (DAILY) or per lecture/period (LECTURE_WISE).',
  })
  @IsEnum(AttendanceType)
  @IsOptional()
  attendanceType?: AttendanceType;

  @Field({
    nullable: true,
    description: 'HH:mm, or HH:mm:ss as the config query returns it (a PostgreSQL time)',
  })
  @IsString()
  @Matches(TIME_OF_DAY, { message: 'openingTime must be HH:mm or HH:mm:ss' })
  @IsOptional()
  openingTime?: string;

  @Field({
    nullable: true,
    description: 'HH:mm, or HH:mm:ss as the config query returns it (a PostgreSQL time)',
  })
  @IsString()
  @Matches(TIME_OF_DAY, { message: 'closingTime must be HH:mm or HH:mm:ss' })
  @IsOptional()
  closingTime?: string;

  @Field(() => [ShiftConfigInput], { nullable: true })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ShiftConfigInput)
  @IsOptional()
  shifts?: ShiftConfigInput[];

  /** Dynamic per-institute notification preferences — shape varies */
  @Field(() => GraphQLJSON, { nullable: true })
  @IsObject()
  @IsOptional()
  notificationPreferences?: Record<string, unknown>;

  /** Dynamic per-institute payroll configuration — shape varies */
  @Field(() => GraphQLJSON, { nullable: true })
  @IsObject()
  @IsOptional()
  payrollConfig?: Record<string, unknown>;

  /** Dynamic per-institute grading system — shape varies */
  @Field(() => GraphQLJSON, { nullable: true })
  @IsObject()
  @IsOptional()
  gradingSystem?: Record<string, unknown>;

  @Field(() => [TermConfigInput], { nullable: true })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TermConfigInput)
  @IsOptional()
  termStructure?: TermConfigInput[];

  @Field(() => SectionStrengthNormsInput, { nullable: true })
  @ValidateNested()
  @Type(() => SectionStrengthNormsInput)
  @IsOptional()
  sectionStrengthNorms?: SectionStrengthNormsInput;

  @Field(() => [TcClearanceDepartment], {
    nullable: true,
    description:
      'Departments that clear a Transfer Certificate request, in display order; empty asks none. A request keeps the departments it started with.',
  })
  @IsArray()
  @ArrayUnique()
  @IsEnum(TcClearanceDepartment, { each: true })
  @IsOptional()
  tcClearanceDepartments?: TcClearanceDepartment[];
}
