import { Field, ID, InputType } from '@nestjs/graphql';
import { AuditMask } from '@roviq/audit';
import { DateOnlyScalar } from '@roviq/nestjs-graphql';
import { IsEnum, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { UserIdentifierType } from '../../../user-profile/user-profile-enums.ts';

@InputType({
  description:
    "An identity number of a student. It replaces the institute's earlier number of the same type, which is then unverified.",
})
export class SetStudentIdentifierInput {
  @Field(() => ID)
  @IsUUID()
  studentProfileId!: string;

  @Field(() => UserIdentifierType)
  @IsEnum(UserIdentifierType)
  type!: UserIdentifierType;

  // Masking is by name in every mutation, so the name is used nowhere else.
  @Field({
    description:
      'The full number. Aadhaar: 12 digits with a valid check digit, spaces and hyphens allowed. PAN: ABCDE1234F. APAAR: 12 digits. Others: 1 to 50 characters, holding no Aadhaar or PAN number.',
  })
  @AuditMask()
  @IsString()
  @MaxLength(64)
  identityNumber!: string;

  // Masked: free text in which a number may be typed by mistake.
  @Field(() => String, {
    nullable: true,
    description:
      'Who issued it, up to 100 characters, holding no Aadhaar or PAN number. Left out: unchanged; null: cleared.',
  })
  @AuditMask()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/^\P{C}*$/u, { message: 'issuingAuthority must be plain text' })
  issuingAuthority?: string | null;

  @Field(() => DateOnlyScalar, {
    nullable: true,
    description: 'Left out: unchanged; null: cleared',
  })
  @IsOptional()
  @IsString()
  validFrom?: string | null;

  @Field(() => DateOnlyScalar, {
    nullable: true,
    description: 'On or after `validFrom`. Left out: unchanged; null: cleared',
  })
  @IsOptional()
  @IsString()
  validTo?: string | null;
}
