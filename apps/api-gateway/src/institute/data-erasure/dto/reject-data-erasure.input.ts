import { Field, InputType } from '@nestjs/graphql';
import { AuditMask } from '@roviq/audit';
import { IsString } from 'class-validator';

@InputType({ description: 'Why the institute refuses an erasure request' })
export class RejectDataErasureInput {
  // Masking is by name in every mutation, so the name is used nowhere else.
  @Field({ description: 'Plain text, 10 to 500 characters; shown to the family' })
  @IsString()
  @AuditMask()
  erasureRejectionText!: string;
}
