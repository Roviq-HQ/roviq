import { Field, ID, InputType } from '@nestjs/graphql';
import { GrievanceCategory } from '@roviq/common-types';
import { IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';

@InputType({ description: 'A concern about personal data' })
export class RaiseGrievanceInput {
  @Field(() => GrievanceCategory)
  @IsEnum(GrievanceCategory)
  category!: GrievanceCategory;

  // The service checks the length, so a bad text answers GRIEVANCE_INVALID.
  @Field({ description: 'Plain text, 20 to 2,000 characters; line breaks are kept' })
  @IsString()
  description!: string;

  @Field(() => ID, {
    nullable: true,
    description: "The student it concerns: the caller's linked child, or the caller's own profile",
  })
  @IsOptional()
  @IsUUID()
  studentProfileId?: string | null;
}
