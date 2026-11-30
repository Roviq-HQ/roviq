import { Field, ID, InputType } from '@nestjs/graphql';
import { AuditMask } from '@roviq/audit';
import { IsOptional, IsString, IsUUID } from 'class-validator';

@InputType({ description: "A request to erase a student's personal data" })
export class RequestDataErasureInput {
  @Field(() => ID)
  @IsUUID()
  studentProfileId!: string;

  // Masking is by name in every mutation, so the name is used nowhere else. The service checks the
  // length, so a bad text answers ERASURE_TEXT_INVALID.
  @Field(() => String, {
    nullable: true,
    description: 'Plain text, up to 1,000 characters; line breaks are kept',
  })
  @IsOptional()
  @IsString()
  @AuditMask()
  erasureRequestNote?: string | null;

  @Field(() => ID, {
    nullable: true,
    description:
      'The guardian a written request came from, linked to the student. Staff only: a guardian asks for themself.',
  })
  @IsOptional()
  @IsUUID()
  guardianProfileId?: string | null;
}
