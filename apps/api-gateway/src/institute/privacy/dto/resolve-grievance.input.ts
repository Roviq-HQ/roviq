import { Field, InputType } from '@nestjs/graphql';
import { AuditMask } from '@roviq/audit';
import { IsString } from 'class-validator';

@InputType({ description: "The institute's answer to a grievance" })
export class ResolveGrievanceInput {
  // Masking is by name in every mutation, so the name is used nowhere else.
  @Field({ description: 'Plain text, 1 to 2,000 characters; line breaks are kept' })
  @IsString()
  @AuditMask()
  grievanceAnswerText!: string;
}
