import { Field, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  CertificateStatus,
  type CertificateTemplateType,
  PRODUCT_NAME,
  TcClearanceDepartment,
  TcStatus,
} from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';
import { DateTimeScalar, I18nTextScalar } from '@roviq/nestjs-graphql';
import { GraphQLJSON } from 'graphql-type-json';

registerEnumType(TcClearanceDepartment, {
  name: 'TcClearanceDepartment',
  description: 'A department that signs off before a Transfer Certificate is prepared',
});

@ObjectType({ description: "One department's clearance of a Transfer Certificate request" })
export class ClearanceEntryObject {
  @Field(() => TcClearanceDepartment)
  department!: TcClearanceDepartment;

  @Field({ description: 'Whether the department (or the principal in its place) cleared it' })
  cleared!: boolean;

  @Field({
    description: 'Whether anyone has decided yet; false with `cleared` false means waiting',
  })
  decided!: boolean;

  @Field({ description: "The principal cleared it in the department's place; `notes` is why" })
  overridden!: boolean;

  @Field(() => String, { nullable: true, description: 'User id of the person who decided' })
  by!: string | null;

  @Field(() => I18nTextScalar, {
    nullable: true,
    description: "First name of the person who decided, from the institute's profile copy",
  })
  byFirstName!: I18nContent | null;

  @Field(() => I18nTextScalar, { nullable: true })
  byLastName!: I18nContent | null;

  @Field(() => String, { nullable: true, description: 'ISO timestamp of the decision' })
  at!: string | null;

  @Field(() => String, {
    nullable: true,
    description: "What is pending (a hold), a remark (a clear), or the principal's reason",
  })
  notes!: string | null;
}

registerEnumType(TcStatus, { name: 'TcStatus' });
registerEnumType(CertificateStatus, { name: 'CertificateStatus' });

@ObjectType({ description: 'Transfer Certificate register entry' })
export class TCModel {
  @Field(() => ID)
  id!: string;

  @Field()
  studentProfileId!: string;

  @Field(() => I18nTextScalar, {
    description: "Student first name (i18n) joined from the institute's profile copy",
  })
  studentFirstName!: I18nContent;

  @Field(() => I18nTextScalar, {
    nullable: true,
    description: "Student last name (i18n) joined from the institute's profile copy",
  })
  studentLastName?: I18nContent | null;

  @Field(() => I18nTextScalar, {
    nullable: true,
    description:
      "Student's standard in the TC's academic year (i18n); null without an academic record",
  })
  standardName?: I18nContent | null;

  @Field()
  tcSerialNumber!: string;

  @Field()
  academicYearId!: string;

  @Field(() => TcStatus)
  status!: TcStatus;

  @Field()
  reason!: string;

  /** 20+ CBSE fields snapshotted at generation — dynamic per board, kept as JSON */
  @Field(() => GraphQLJSON, {
    nullable: true,
    description: 'CBSE TC fields frozen at generation (see CbseTcData)',
  })
  tcData?: Record<string, unknown>;

  @Field(() => [ClearanceEntryObject], {
    description:
      "The departments the request asks, in the institute's order; empty when none is asked",
  })
  clearances!: ClearanceEntryObject[];

  /** Resolved into `pdf` by TcPdfResolver. */
  pdfFileId!: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'Public page the QR code on the TC opens; null until the TC is issued',
  })
  verificationUrl?: string | null;

  @Field(() => Boolean)
  isDuplicate!: boolean;

  @Field(() => String, {
    nullable: true,
    description: 'For a duplicate, the issued TC it copies; null on an original',
  })
  originalTcId?: string | null;

  @Field(() => Boolean, { nullable: true })
  isCounterSigned?: boolean | null;

  @Field(() => DateTimeScalar)
  createdAt!: Date;
}

@ObjectType({
  description:
    "A department's clearance decision as saved: the request's status and every department's entry, without the TC data",
})
export class TcClearanceDecisionModel {
  @Field(() => ID)
  id!: string;

  @Field(() => TcStatus)
  status!: TcStatus;

  @Field(() => [ClearanceEntryObject], {
    description: "Every department of the request, in the institute's order",
  })
  clearances!: ClearanceEntryObject[];
}

@ObjectType({
  description: 'A Transfer Certificate request waiting on the clearance desk; carries no TC data',
})
export class TcClearanceRequestModel {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  studentProfileId!: string;

  @Field(() => I18nTextScalar)
  studentFirstName!: I18nContent;

  @Field(() => I18nTextScalar, { nullable: true })
  studentLastName!: I18nContent | null;

  @Field()
  admissionNumber!: string;

  @Field(() => I18nTextScalar, {
    nullable: true,
    description: "The student's standard in the TC's academic year",
  })
  standardName!: I18nContent | null;

  @Field(() => I18nTextScalar, { nullable: true })
  sectionName!: I18nContent | null;

  @Field({ description: 'Why the student is leaving, as requested' })
  reason!: string;

  @Field(() => DateTimeScalar)
  requestedAt!: Date;

  @Field(() => [ClearanceEntryObject], {
    description: "Every department of the request, in the institute's order",
  })
  clearances!: ClearanceEntryObject[];
}

@ObjectType({ description: 'One step of a certificate approval chain and its decision' })
export class CertificateApprovalModel {
  @Field(() => ID)
  roleId!: string;

  @Field(() => I18nTextScalar, { nullable: true, description: 'Null when the role was deleted' })
  roleName!: I18nContent | null;

  @Field(() => String, { nullable: true, description: 'APPROVED, REJECTED, or null while open' })
  decision!: 'APPROVED' | 'REJECTED' | null;

  @Field(() => String, { nullable: true, description: 'ISO timestamp of the decision' })
  decidedAt!: string | null;

  @Field(() => String, { nullable: true, description: 'Why the step was rejected' })
  reason!: string | null;
}

@ObjectType({ description: 'Issued certificate (bonafide, character, etc.)' })
export class CertificateModel {
  @Field(() => ID)
  id!: string;

  @Field()
  templateId!: string;

  @Field(() => String, { nullable: true })
  studentProfileId?: string | null;

  @Field(() => I18nTextScalar, {
    nullable: true,
    description:
      "Student's first name (i18n) from the institute's profile copy; null for a staff certificate or a student who is no longer readable",
  })
  studentFirstName!: I18nContent | null;

  @Field(() => I18nTextScalar, {
    nullable: true,
    description: "Student's last name (i18n) from the institute's profile copy",
  })
  studentLastName!: I18nContent | null;

  @Field(() => String, {
    nullable: true,
    description: "Student's admission number, to tell apart students with the same name",
  })
  studentAdmissionNumber!: string | null;

  @Field(() => String, { nullable: true })
  staffProfileId?: string | null;

  @Field()
  serialNumber!: string;

  @Field(() => CertificateStatus)
  status!: CertificateStatus;

  // Drizzle types jsonb columns as `unknown` (the contents are template-driven
  // and depend on the certificate's template type). Keep the field type
  // aligned with `issuedCertificates.$inferSelect` so resolvers don't need
  // `as Promise<CertificateModel>` casts (CE-001).
  @Field(() => GraphQLJSON)
  certificateData!: unknown;

  /** Resolved into `pdf` by CertificatePdfResolver. */
  pdfFileId!: string | null;

  @Field(() => String, { nullable: true })
  purpose?: string | null;

  @Field(() => [CertificateApprovalModel], {
    description: "The template's approval chain when requested, with each step's decision",
  })
  approvals!: CertificateApprovalModel[];

  @Field({ description: 'Whether the caller decides the step the certificate waits at' })
  awaitingCaller!: boolean;

  @Field(() => String, {
    nullable: true,
    description: 'Why an institute admin cancelled it before it was issued',
  })
  cancelReason!: string | null;

  @Field(() => DateTimeScalar)
  createdAt!: Date;
}

@ObjectType({ description: 'A certificate template staff pick by name when issuing a certificate' })
export class CertificateTemplateModel {
  @Field(() => ID)
  id!: string;

  @Field(() => I18nTextScalar, { description: 'Name shown in the picker, `{ en, hi }`' })
  name!: I18nContent;

  @Field(() => String, { description: 'Certificate type, e.g. BONAFIDE_CERTIFICATE' })
  type!: CertificateTemplateType;

  @Field({ description: 'A deactivated template takes no new requests' })
  isActive!: boolean;
}

@ObjectType({ description: 'A value the requester types in, printed where its {{key}} is' })
export class CertificateTemplateFieldModel {
  @Field()
  key!: string;

  @Field(() => I18nTextScalar)
  label!: I18nContent;

  @Field()
  required!: boolean;
}

@ObjectType({ description: 'One sign-off step of a template, by role' })
export class CertificateApprovalStepModel {
  @Field(() => ID)
  roleId!: string;

  @Field(() => I18nTextScalar, {
    nullable: true,
    description: "The role's name; null when the role no longer exists",
  })
  roleName!: I18nContent | null;
}

@ObjectType({ description: 'A certificate template with its wording, fields and approval chain' })
export class CertificateTemplateDetailsModel extends CertificateTemplateModel {
  @Field(() => String, {
    description: 'Plain text with {{placeholder}} names; paragraphs separated by a blank line',
  })
  templateContent!: string;

  @Field(() => [CertificateTemplateFieldModel])
  fields!: CertificateTemplateFieldModel[];

  @Field(() => [CertificateApprovalStepModel])
  approvalChain!: CertificateApprovalStepModel[];

  @Field(() => Int, { description: 'Send back with a change; a newer version refuses it' })
  version!: number;

  @Field(() => DateTimeScalar)
  updatedAt!: Date;
}

@ObjectType({
  description: 'A certificate as it would print for a student, before it is requested',
})
export class CertificatePreviewModel {
  @Field({ description: 'An HTML page for a sandboxed iframe; every value is escaped' })
  html!: string;

  @Field(() => GraphQLJSON, {
    description: `The ${PRODUCT_NAME} facts the text uses, by placeholder name, as they would print`,
  })
  facts!: Record<string, string>;

  @Field(() => [String], {
    description: 'Placeholders of facts the record does not hold; a request would be refused',
  })
  missingFacts!: string[];
}

@ObjectType({ description: 'An institute role that may be named in an approval chain' })
export class CertificateApproverRoleModel {
  @Field(() => ID)
  id!: string;

  @Field(() => I18nTextScalar)
  name!: I18nContent;
}
