import { Field, ID, InputType } from '@nestjs/graphql';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CertificateFieldValueInput } from './certificate-template.input.ts';

/**
 * Input for the `previewCertificate` query — renders a certificate
 * template's text with a student's data substituted in, without
 * persisting an `issued_certificates` row.
 *
 * Used by the "Preview" button in the Issue Certificate dialog so
 * operators can verify the output before committing to issuance
 * (ROV-170).
 */
@InputType({
  description:
    "Input for previewing a certificate template with a student's data, without persisting an issued certificate row.",
})
export class PreviewCertificateInput {
  @IsUUID()
  @Field(() => ID, { description: 'Certificate template ID to render.' })
  templateId!: string;

  @IsUUID()
  @Field(() => ID, { description: 'Student profile ID whose data populates the template fields.' })
  studentProfileId!: string;

  @IsString()
  @IsOptional()
  @Field(() => String, {
    nullable: true,
    description:
      'Purpose string substituted into the certificate body, e.g. "Bank Loan", "Scholarship".',
  })
  @MaxLength(255)
  purpose?: string;

  @Field(() => [CertificateFieldValueInput], {
    nullable: true,
    description: "Values for the template's own fields, as typed so far.",
  })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => CertificateFieldValueInput)
  @ArrayMaxSize(20)
  fieldValues?: CertificateFieldValueInput[];
}
