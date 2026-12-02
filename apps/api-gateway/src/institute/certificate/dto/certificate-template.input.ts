import { Field, ID, InputType, Int } from '@nestjs/graphql';
import {
  CERTIFICATE_TEMPLATE_TYPE_VALUES,
  type CertificateTemplateType,
} from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';
import { I18nTextScalar } from '@roviq/nestjs-graphql';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

@InputType({ description: 'A value the requester types in when asking for the certificate.' })
export class CertificateTemplateFieldInput {
  @Field({ description: 'camelCase name used in the text as {{key}}, at most 40 characters.' })
  @IsString()
  @Matches(/^[a-z][a-zA-Z0-9]{0,39}$/)
  key!: string;

  @Field(() => I18nTextScalar, { description: 'Label shown to the requester, `{ en, hi }`.' })
  @IsNotEmpty()
  label!: I18nContent;

  @Field({ description: 'Whether the requester must fill it.' })
  @IsBoolean()
  required!: boolean;
}

@InputType({ description: 'One sign-off a certificate needs before it is issued.' })
export class CertificateApprovalStepInput {
  @Field(() => ID, {
    description:
      'An institute role whose members approve this step; it must hold approve Certificate.',
  })
  @IsUUID()
  roleId!: string;
}

@InputType({ description: 'What a certificate template prints and asks for.' })
export class CertificateTemplateContentInput {
  @Field(() => I18nTextScalar, { description: 'Template name, `{ en, hi }`; `en` is required.' })
  @IsNotEmpty()
  name!: I18nContent;

  @Field({
    description:
      'Plain text with {{placeholder}} names, paragraphs separated by a blank line. At most 10,000 characters.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10_000)
  templateContent!: string;

  @Field(() => [CertificateTemplateFieldInput], {
    description: 'Values the requester types in, at most 20.',
  })
  @ValidateNested({ each: true })
  @Type(() => CertificateTemplateFieldInput)
  @ArrayMaxSize(20)
  fields!: CertificateTemplateFieldInput[];

  @Field(() => [CertificateApprovalStepInput], {
    description: 'Roles that sign off, in order, at most 5; empty when none is needed.',
  })
  @ValidateNested({ each: true })
  @Type(() => CertificateApprovalStepInput)
  @ArrayMaxSize(5)
  approvalChain!: CertificateApprovalStepInput[];
}

@InputType({ description: 'A new certificate template.' })
export class CreateCertificateTemplateInput extends CertificateTemplateContentInput {
  @Field(() => String, { description: 'Certificate type, e.g. BONAFIDE_CERTIFICATE; fixed later.' })
  @IsIn(CERTIFICATE_TEMPLATE_TYPE_VALUES.filter((t) => t !== 'TRANSFER_CERTIFICATE'))
  type!: CertificateTemplateType;
}

@InputType({ description: 'Changes to a certificate template.' })
export class UpdateCertificateTemplateInput extends CertificateTemplateContentInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int, { description: 'The version the editor read; a newer one is refused.' })
  @IsInt()
  @Min(1)
  version!: number;
}

@InputType({ description: 'A template id with the version the caller read.' })
export class CertificateTemplateVersionInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  version!: number;
}

@InputType({ description: "A value for one of the template's own fields." })
export class CertificateFieldValueInput {
  @Field()
  @IsString()
  @MaxLength(40)
  key!: string;

  @Field({ description: 'At most 200 characters.' })
  @IsString()
  @MaxLength(200)
  value!: string;
}

@InputType({ description: 'Reason for refusing a certificate at an approval step.' })
export class RejectCertificateInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field({ description: 'Why it is refused, 3 to 500 characters; the requester reads it.' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

@InputType({ description: 'Reason for cancelling a certificate before it is issued.' })
export class CancelCertificateInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field({ description: 'Why it is cancelled, 3 to 500 characters; kept with the certificate.' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
