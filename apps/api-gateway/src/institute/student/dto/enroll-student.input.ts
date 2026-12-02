import { Field, ID, InputType } from '@nestjs/graphql';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export const OVERRIDE_REASON_DESCRIPTION =
  'Why the student is placed in a section already at its hard maximum. Needed then, and accepted only when the institute allows exemptions; kept with the placement. Up to 500 characters.';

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
  @MaxLength(500)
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
  @MaxLength(500)
  overrideReason?: string;
}
