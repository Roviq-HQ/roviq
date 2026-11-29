import { Field, ID, InputType } from '@nestjs/graphql';
import { AuditMask } from '@roviq/audit';
import { GrievanceCategory } from '@roviq/common-types';
import { IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';

@InputType({ description: 'A concern about personal data' })
export class RaiseGrievanceInput {
  @Field(() => GrievanceCategory)
  @IsEnum(GrievanceCategory)
  category!: GrievanceCategory;

  // Masking is by name in every mutation, so the name is used nowhere else. The service checks the
  // length, so a bad text answers GRIEVANCE_INVALID.
  @Field({ description: 'Plain text, 20 to 2,000 characters; line breaks are kept' })
  @IsString()
  @AuditMask()
  grievanceText!: string;

  @Field(() => ID, {
    nullable: true,
    description: "The student it concerns: the caller's linked child, or the caller's own profile",
  })
  @IsOptional()
  @IsUUID()
  studentProfileId?: string | null;
}
