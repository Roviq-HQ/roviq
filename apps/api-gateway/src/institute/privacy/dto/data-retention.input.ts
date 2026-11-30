import { Field, InputType, Int } from '@nestjs/graphql';
import { IsInt, IsOptional } from 'class-validator';

// The service checks the bounds, so a bad period answers DATA_RETENTION_INVALID.
@InputType({ description: 'How long the institute keeps what did not lead to an admission' })
export class DataRetentionInput {
  @Field(() => Int, {
    nullable: true,
    description: 'Calendar months after an enquiry was lost or dropped, 6 to 120; null is off',
  })
  @IsOptional()
  @IsInt()
  closedEnquiryMonths?: number | null;

  @Field(() => Int, {
    nullable: true,
    description:
      'Days after an application was rejected, withdrawn or expired, 90 to 3,650; null is off',
  })
  @IsOptional()
  @IsInt()
  nonAdmittedApplicationDays?: number | null;
}
