import { Field, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  AcademicStatus,
  AdmissionType,
  Gender,
  MinorityType,
  PromotionStatus,
  SocialCategory,
  StudentStream,
} from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';
import { DateOnlyScalar, DateTimeScalar, I18nTextScalar } from '@roviq/nestjs-graphql';
import { createConnectionType } from '../../../common/pagination/relay-pagination.model.ts';

@ObjectType({ description: 'Emergency contact within medical info' })
export class EmergencyContactObject {
  @Field({ nullable: true })
  name?: string;

  @Field({ nullable: true })
  phone?: string;

  @Field({ nullable: true })
  relationship?: string;
}

@ObjectType({ description: 'Student medical information' })
export class MedicalInfoObject {
  @Field(() => [String], {
    nullable: true,
    description: 'Known allergies (food, drug, environmental)',
  })
  allergies?: string[];

  @Field(() => [String], {
    nullable: true,
    description: 'Chronic conditions (asthma, diabetes, epilepsy, etc.)',
  })
  conditions?: string[];

  @Field(() => [String], { nullable: true, description: 'Current medications' })
  medications?: string[];

  @Field(() => EmergencyContactObject, {
    nullable: true,
    description: 'Emergency contact (separate from guardian)',
  })
  emergency_contact?: EmergencyContactObject;
}

registerEnumType(Gender, { name: 'Gender' });
registerEnumType(AcademicStatus, {
  name: 'AcademicStatus',
  description: 'Student lifecycle state at an institute.',
});
registerEnumType(AdmissionType, {
  name: 'AdmissionType',
  description: 'How the student was admitted.',
});
registerEnumType(SocialCategory, {
  name: 'SocialCategory',
  description: 'Social category for government reporting (UDISE+, RTE Act).',
});
registerEnumType(MinorityType, {
  name: 'MinorityType',
  description: 'Religious minority community per National Commission for Minorities Act.',
});
registerEnumType(PromotionStatus, {
  name: 'PromotionStatus',
  description:
    'Year-end result recorded on a student year record. The year rollover reads it: PROMOTED moves up, DETAINED stays, GRADUATED and TRANSFERRED are not carried; PENDING or none moves up (stays in a COACHING institute).',
});
registerEnumType(StudentStream, {
  name: 'StudentStream',
  description: 'Academic stream for senior secondary students (Class 11–12).',
});

@ObjectType({
  description: 'Student profile with resolved user profile and current academic record',
})
export class StudentModel {
  @Field(() => ID)
  id!: string;

  @Field(() => String, { nullable: true })
  tenantId!: string;

  @Field(() => String, { nullable: true })
  userId!: string;

  @Field(() => String, { nullable: true })
  membershipId!: string;

  // ── Personal (from tenant_user_profiles) ────────────────
  /** Multilingual via i18nText; resolved via useI18nField() on the frontend. */
  @Field(() => I18nTextScalar)
  firstName!: I18nContent;

  /** Multilingual via i18nText; resolved via useI18nField() on the frontend. */
  @Field(() => I18nTextScalar, { nullable: true })
  lastName?: I18nContent | null;

  @Field(() => Gender, { nullable: true })
  gender?: Gender | null;

  @Field(() => DateOnlyScalar, { nullable: true })
  dateOfBirth?: string | null;

  @Field(() => String, { nullable: true })
  bloodGroup?: string | null;

  @Field(() => String, { nullable: true })
  religion?: string | null;

  @Field(() => String, { nullable: true })
  motherTongue?: string | null;

  /** Not a GraphQL field: `profileImage` is resolved from it (profileImageResolverFor). */
  profileImageFileId?: string | null;

  // ── Admission ───────────────────────────────────────────
  @Field(() => String, { nullable: true })
  admissionNumber!: string;

  @Field(() => DateOnlyScalar)
  admissionDate!: string;

  @Field(() => String, { nullable: true })
  admissionClass?: string | null;

  @Field(() => AdmissionType, { nullable: true })
  admissionType!: AdmissionType;

  // ── Academic status ─────────────────────────────────────
  @Field(() => AcademicStatus, { nullable: true })
  academicStatus!: AcademicStatus;

  // ── Regulatory ──────────────────────────────────────────
  @Field(() => SocialCategory, { nullable: true })
  socialCategory!: SocialCategory;

  @Field(() => String, { nullable: true })
  caste?: string | null;

  @Field(() => Boolean, { nullable: true })
  isMinority!: boolean;

  @Field(() => MinorityType, { nullable: true })
  minorityType?: MinorityType | null;

  @Field(() => Boolean, { nullable: true })
  isBpl!: boolean;

  @Field(() => Boolean, { nullable: true })
  isCwsn!: boolean;

  @Field(() => String, { nullable: true })
  cwsnType?: string | null;

  @Field(() => Boolean, { nullable: true })
  isRteAdmitted!: boolean;

  @Field(() => String, { nullable: true })
  rteCertificate?: string | null;

  // ── TC ──────────────────────────────────────────────────
  @Field(() => Boolean, { nullable: true })
  tcIssued!: boolean;

  @Field(() => String, { nullable: true })
  tcNumber?: string | null;

  @Field(() => DateOnlyScalar, { nullable: true })
  tcIssuedDate?: string | null;

  @Field(() => String, { nullable: true })
  tcReason?: string | null;

  @Field(() => DateOnlyScalar, { nullable: true })
  dateOfLeaving?: string | null;

  // ── Previous institute ─────────────────────────────────────
  @Field(() => String, { nullable: true })
  previousSchoolName?: string | null;

  @Field(() => String, { nullable: true })
  previousSchoolBoard?: string | null;

  // ── Current academic record ─────────────────────────────
  /**
   * Id of the student_academics row for the currently-active academic year.
   * Needed by mutations that target the academic record (e.g. section
   * change) so clients don't have to re-query. Null when the student has no
   * row in the active year (e.g. just-created student, archived year).
   */
  @Field(() => String, { nullable: true })
  currentStudentAcademicId?: string | null;

  @Field(() => String, { nullable: true })
  currentStandardId?: string | null;

  @Field(() => String, { nullable: true })
  currentSectionId?: string | null;

  @Field(() => String, { nullable: true })
  currentAcademicYearId?: string | null;

  @Field(() => String, { nullable: true })
  rollNumber?: string | null;

  /** Denormalised standard/section names for list view. */
  @Field(() => I18nTextScalar, { nullable: true })
  currentStandardName?: I18nContent | null;

  @Field(() => I18nTextScalar, { nullable: true })
  currentSectionName?: I18nContent | null;

  @Field(() => PromotionStatus, {
    nullable: true,
    description: 'Year-end result recorded on the year record this row shows.',
  })
  promotionStatus?: PromotionStatus | null;

  /**
   * Primary guardian (is_primary_contact = true) display name — denormalised
   * onto the list row to avoid N+1 lookups on the students table.
   * Resolved from the institute's tenant_user_profiles joined through guardian_profiles.
   */
  @Field(() => ID, {
    nullable: true,
    description: 'Guardian profile id of the primary contact, for linking to that guardian',
  })
  primaryGuardianProfileId?: string | null;

  @Field(() => I18nTextScalar, { nullable: true })
  primaryGuardianFirstName?: I18nContent | null;

  @Field(() => I18nTextScalar, { nullable: true })
  primaryGuardianLastName?: I18nContent | null;

  // ── Medical ─────────────────────────────────────────────
  @Field(() => MedicalInfoObject, { nullable: true, description: 'Student medical information' })
  medicalInfo?: MedicalInfoObject | null;

  // ── Metadata ────────────────────────────────────────────
  @Field(() => Int, { nullable: true })
  version!: number;

  @Field(() => DateTimeScalar, { nullable: true })
  createdAt!: Date;

  @Field(() => DateTimeScalar, { nullable: true })
  updatedAt!: Date;
}

/** Relay-style StudentConnection for paginated list */
export const { ConnectionType: StudentConnection, EdgeType: StudentEdge } = createConnectionType(
  StudentModel,
  'Student',
);
