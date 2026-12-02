import { Field, ID, InputType } from '@nestjs/graphql';
import { CAPACITY_OVERRIDE_REASON_MAX } from '@roviq/common-types';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export const OVERRIDE_REASON_DESCRIPTION = `Why the student is placed in a section already at its hard maximum. Needed then, and accepted only when the institute allows exemptions; kept with the placement, trimmed. Up to ${CAPACITY_OVERRIDE_REASON_MAX} characters (code points).`;

@InputType({ description: 'Input for enrolling a student in a section (ROV-154)' })
export class EnrollStudentInput {
  @Field(() => ID)
  @IsUUID()
  studentProfileId!: string;

  @Field(() => ID)
  @IsUUID()
  academicYearId!: string;

  @Field(() => ID)
  @IsUUID()
  standardId!: string;

  @Field(() => ID)
  @IsUUID()
  sectionId!: string;

  @Field({ nullable: true, description: OVERRIDE_REASON_DESCRIPTION })
  @IsOptional()
  @IsString()
  @MaxLength(CAPACITY_OVERRIDE_REASON_MAX)
  overrideReason?: string;
}

@InputType({ description: 'Input for changing a student section (ROV-154)' })
export class UpdateStudentSectionInput {
  @Field(() => ID)
  @IsUUID()
  studentAcademicId!: string;

  @Field(() => ID, { description: 'Target section to move the student to' })
  @IsUUID()
  newSectionId!: string;

  @Field({ nullable: true, description: OVERRIDE_REASON_DESCRIPTION })
  @IsOptional()
  @IsString()
  @MaxLength(CAPACITY_OVERRIDE_REASON_MAX)
  overrideReason?: string;
}
