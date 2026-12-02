import {
  ACADEMIC_STATUS_VALUES,
  ACADEMIC_YEAR_STATUS_VALUES,
  ADDRESS_TYPE_VALUES,
  ADMISSION_APPLICATION_STATUS_VALUES,
  ADMISSION_TYPE_VALUES,
  AFFILIATION_STATUS_VALUES,
  ASSESSMENT_COMPONENT_VALUES,
  ATTENDANCE_MODE_VALUES,
  ATTENDANCE_STATUS_VALUES,
  ATTENDANCE_TYPE_VALUES,
  BATCH_STATUS_VALUES,
  BOARD_TYPE_VALUES,
  BOT_RATE_LIMIT_TIER_VALUES,
  BOT_STATUS_VALUES,
  BOT_TYPE_VALUES,
  CERTIFICATE_STATUS_VALUES,
  CERTIFICATE_TEMPLATE_TYPE_VALUES,
  COMPETENCY_LEVEL_VALUES,
  COMPLIANCE_REPORT_TYPE_VALUES,
  DATA_ERASURE_CHANNEL_VALUES,
  DATA_ERASURE_STATUS_VALUES,
  DAY_SESSION_VALUES,
  DEVICE_PLATFORM_VALUES,
  DOMAIN_GROUP_TYPE_VALUES,
  DYNAMIC_GROUP_STATUS_VALUES,
  EDUCATION_LEVEL_VALUES,
  EMPLOYMENT_TYPE_VALUES,
  ENQUIRY_SOURCE_VALUES,
  ENQUIRY_STATUS_VALUES,
  ERASURE_STUDENT_STATE_VALUES,
  EXAM_STATUS_VALUES,
  EXAM_TYPE_VALUES,
  EXPORT_REPORT_STATUS_VALUES,
  FILE_PURPOSE_VALUES,
  FILE_STATUS_VALUES,
  FILE_VISIBILITY_VALUES,
  FORM_HELP_MODE_VALUES,
  GENDER_RESTRICTION_VALUES,
  GENDER_VALUES,
  GRADING_SCHEME_KIND_VALUES,
  GRIEVANCE_CATEGORY_VALUES,
  GRIEVANCE_STATUS_VALUES,
  GROUP_MEMBER_SOURCE_VALUES,
  GROUP_MEMBERSHIP_TYPE_VALUES,
  GROUP_STATUS_VALUES,
  GROUP_TYPE_VALUES,
  GUARDIAN_EDUCATION_LEVEL_VALUES,
  GUARDIAN_RELATIONSHIP_VALUES,
  HOLIDAY_TYPE_VALUES,
  INSTITUTE_IDENTIFIER_TYPE_VALUES,
  INSTITUTE_STATUS_VALUES,
  INSTITUTE_SUSPENSION_SOURCE_VALUES,
  INSTITUTE_TYPE_VALUES,
  LEAVE_STATUS_VALUES,
  LEAVE_TYPE_VALUES,
  MEMBERSHIP_STATUS_VALUES,
  MESSAGE_TEMPLATE_STATUS_VALUES,
  MESSAGING_SENDER_STATUS_VALUES,
  MINORITY_TYPE_VALUES,
  NEP_STAGE_VALUES,
  NOTIFICATION_CHANNEL_VALUES,
  NOTIFICATION_DELIVERY_STATUS_VALUES,
  PERIOD_KIND_VALUES,
  PROMOTION_STATUS_VALUES,
  QUALIFICATION_TYPE_VALUES,
  REPORT_CARD_STATUS_VALUES,
  RESELLER_STATUS_VALUES,
  RESELLER_TIER_VALUES,
  RESULT_STATUS_VALUES,
  ROLE_STATUS_VALUES,
  SETUP_STATUS_VALUES,
  SOCIAL_CATEGORY_VALUES,
  STREAM_TYPE_VALUES,
  STRUCTURE_FRAMEWORK_VALUES,
  STUDENT_STREAM_VALUES,
  SUBJECT_TYPE_VALUES,
  TC_STATUS_VALUES,
  TIMETABLE_OVERRIDE_TYPE_VALUES,
  TIMETABLE_STATUS_VALUES,
  USER_DOCUMENT_TYPE_VALUES,
  USER_IDENTIFIER_TYPE_VALUES,
  USER_STATUS_VALUES,
  WEEKDAY_VALUES,
} from '@roviq/common-types';
import { pgEnum } from 'drizzle-orm/pg-core';

// ── Auth domain enums ────────────────────────────────
export const userStatus = pgEnum('UserStatus', USER_STATUS_VALUES);
export const membershipStatus = pgEnum('MembershipStatus', MEMBERSHIP_STATUS_VALUES);
export const roleStatus = pgEnum('RoleStatus', ROLE_STATUS_VALUES);
export const formHelpMode = pgEnum('FormHelpMode', FORM_HELP_MODE_VALUES);

// ── Institute domain enums ─────────────────────────────
export const instituteStatus = pgEnum('InstituteStatus', INSTITUTE_STATUS_VALUES);
export const instituteSuspensionSource = pgEnum(
  'InstituteSuspensionSource',
  INSTITUTE_SUSPENSION_SOURCE_VALUES,
);
export const instituteType = pgEnum('InstituteType', INSTITUTE_TYPE_VALUES);
export const structureFramework = pgEnum('StructureFramework', STRUCTURE_FRAMEWORK_VALUES);
export const setupStatus = pgEnum('SetupStatus', SETUP_STATUS_VALUES);
export const identifierType = pgEnum('IdentifierType', INSTITUTE_IDENTIFIER_TYPE_VALUES);
export const boardType = pgEnum('BoardType', BOARD_TYPE_VALUES);
export const affiliationStatus = pgEnum('AffiliationStatus', AFFILIATION_STATUS_VALUES);
export const attendanceType = pgEnum('AttendanceType', ATTENDANCE_TYPE_VALUES);
export const attendanceStatus = pgEnum('AttendanceStatus', ATTENDANCE_STATUS_VALUES);
export type AttendanceStatus = (typeof attendanceStatus.enumValues)[number];
export const attendanceMode = pgEnum('AttendanceMode', ATTENDANCE_MODE_VALUES);
export type AttendanceMode = (typeof attendanceMode.enumValues)[number];

export const leaveType = pgEnum('LeaveType', LEAVE_TYPE_VALUES);
export type LeaveType = (typeof leaveType.enumValues)[number];
export const leaveStatus = pgEnum('LeaveStatus', LEAVE_STATUS_VALUES);
export type LeaveStatus = (typeof leaveStatus.enumValues)[number];
export const grievanceCategory = pgEnum('GrievanceCategory', GRIEVANCE_CATEGORY_VALUES);
export const grievanceStatus = pgEnum('GrievanceStatus', GRIEVANCE_STATUS_VALUES);
export const dataErasureStatus = pgEnum('DataErasureStatus', DATA_ERASURE_STATUS_VALUES);
export const dataErasureChannel = pgEnum('DataErasureChannel', DATA_ERASURE_CHANNEL_VALUES);
export const erasureStudentState = pgEnum('ErasureStudentState', ERASURE_STUDENT_STATE_VALUES);
export const fileVisibility = pgEnum('FileVisibility', FILE_VISIBILITY_VALUES);
export const fileStatus = pgEnum('FileStatus', FILE_STATUS_VALUES);
export const filePurpose = pgEnum('FilePurpose', FILE_PURPOSE_VALUES);
export const complianceReportType = pgEnum('ComplianceReportType', COMPLIANCE_REPORT_TYPE_VALUES);
export const exportReportStatus = pgEnum('ExportReportStatus', EXPORT_REPORT_STATUS_VALUES);
export const holidayType = pgEnum('HolidayType', HOLIDAY_TYPE_VALUES);
export type HolidayType = (typeof holidayType.enumValues)[number];
export const academicYearStatus = pgEnum('AcademicYearStatus', ACADEMIC_YEAR_STATUS_VALUES);

// ── Academic structure enums ───────────────────────────
export const educationLevel = pgEnum('EducationLevel', EDUCATION_LEVEL_VALUES);
export type EducationLevel = (typeof educationLevel.enumValues)[number];
export const nepStage = pgEnum('NepStage', NEP_STAGE_VALUES);
export const streamType = pgEnum('StreamType', STREAM_TYPE_VALUES);
export const genderRestriction = pgEnum('GenderRestriction', GENDER_RESTRICTION_VALUES);
export type GenderRestriction = (typeof genderRestriction.enumValues)[number];
export const batchStatus = pgEnum('BatchStatus', BATCH_STATUS_VALUES);
export const subjectType = pgEnum('SubjectType', SUBJECT_TYPE_VALUES);
export type SubjectType = (typeof subjectType.enumValues)[number];

// ── Timetable domain enums ─────────────────────────────
export const timetableStatus = pgEnum('TimetableStatus', TIMETABLE_STATUS_VALUES);
export type TimetableStatus = (typeof timetableStatus.enumValues)[number];
export const weekday = pgEnum('Weekday', WEEKDAY_VALUES);
export type Weekday = (typeof weekday.enumValues)[number];
export const periodKind = pgEnum('PeriodKind', PERIOD_KIND_VALUES);
export type PeriodKind = (typeof periodKind.enumValues)[number];
export const daySession = pgEnum('DaySession', DAY_SESSION_VALUES);
export type DaySession = (typeof daySession.enumValues)[number];

// ── Examination domain enums ───────────────────────────
export const examType = pgEnum('ExamType', EXAM_TYPE_VALUES);
export type ExamType = (typeof examType.enumValues)[number];
export const examStatus = pgEnum('ExamStatus', EXAM_STATUS_VALUES);
export type ExamStatus = (typeof examStatus.enumValues)[number];
export const assessmentComponent = pgEnum('AssessmentComponent', ASSESSMENT_COMPONENT_VALUES);
export type AssessmentComponent = (typeof assessmentComponent.enumValues)[number];
export const gradingSchemeKind = pgEnum('GradingSchemeKind', GRADING_SCHEME_KIND_VALUES);
export type GradingSchemeKind = (typeof gradingSchemeKind.enumValues)[number];
export const competencyLevel = pgEnum('CompetencyLevel', COMPETENCY_LEVEL_VALUES);
export type CompetencyLevel = (typeof competencyLevel.enumValues)[number];
export const reportCardStatus = pgEnum('ReportCardStatus', REPORT_CARD_STATUS_VALUES);
export type ReportCardStatus = (typeof reportCardStatus.enumValues)[number];
export const resultStatus = pgEnum('ResultStatus', RESULT_STATUS_VALUES);
export type ResultStatus = (typeof resultStatus.enumValues)[number];
export const timetableOverrideType = pgEnum(
  'TimetableOverrideType',
  TIMETABLE_OVERRIDE_TYPE_VALUES,
);
export type TimetableOverrideType = (typeof timetableOverrideType.enumValues)[number];

export const groupType = pgEnum('GroupType', GROUP_TYPE_VALUES);

export const resellerTier = pgEnum('ResellerTier', RESELLER_TIER_VALUES);
export const resellerStatus = pgEnum('ResellerStatus', RESELLER_STATUS_VALUES);

export const groupStatus = pgEnum('GroupStatus', GROUP_STATUS_VALUES);

/** Dynamic group (Groups Engine) lifecycle state — distinct from institute-group GroupStatus. */
export const dynamicGroupStatus = pgEnum('DynamicGroupStatus', DYNAMIC_GROUP_STATUS_VALUES);

// ── User profile enums ─────────────────────────────────
/**
 * Guardian's highest completed education qualification.
 *
 * The value tuple lives in `@roviq/common-types` so `apps/api-gateway`
 * (which is NOT allowed to depend on `@roviq/database`) and this Drizzle
 * schema share one single source of truth.
 *
 * Distinct from the academic `educationLevel` pgEnum above, which groups
 * student classes (PRE_PRIMARY … SENIOR_SECONDARY).
 */
export const guardianEducationLevel = pgEnum(
  'GuardianEducationLevel',
  GUARDIAN_EDUCATION_LEVEL_VALUES,
);

/** Relationship of a guardian to the student. Values imported from @roviq/common-types. */
export const guardianRelationship = pgEnum('GuardianRelationship', GUARDIAN_RELATIONSHIP_VALUES);

// ── Student profile enums ──────────────────────────────
export const academicStatus = pgEnum('AcademicStatus', ACADEMIC_STATUS_VALUES);
export const admissionType = pgEnum('AdmissionType', ADMISSION_TYPE_VALUES);
export const socialCategory = pgEnum('SocialCategory', SOCIAL_CATEGORY_VALUES);
export const minorityType = pgEnum('MinorityType', MINORITY_TYPE_VALUES);
export const studentStream = pgEnum('StudentStream', STUDENT_STREAM_VALUES);

// ── Staff profile enums ───────────────────────────────
export const employmentType = pgEnum('EmploymentType', EMPLOYMENT_TYPE_VALUES);

// ── User profile enums ────────────────────────────────
export const gender = pgEnum('Gender', GENDER_VALUES);
export const addressType = pgEnum('AddressType', ADDRESS_TYPE_VALUES);
export const userIdentifierType = pgEnum('UserIdentifierType', USER_IDENTIFIER_TYPE_VALUES);

// ── Admission domain enums ────────────────────────────
export const admissionApplicationStatus = pgEnum(
  'AdmissionApplicationStatus',
  ADMISSION_APPLICATION_STATUS_VALUES,
);
export const enquiryStatus = pgEnum('EnquiryStatus', ENQUIRY_STATUS_VALUES);
export const enquirySource = pgEnum('EnquirySource', ENQUIRY_SOURCE_VALUES);
export const certificateStatus = pgEnum('CertificateStatus', CERTIFICATE_STATUS_VALUES);

// ── Groups domain enums ───────────────────────────────
export const groupMembershipType = pgEnum('GroupMembershipType', GROUP_MEMBERSHIP_TYPE_VALUES);
export const groupMemberSource = pgEnum('GroupMemberSource', GROUP_MEMBER_SOURCE_VALUES);
export const domainGroupType = pgEnum('DomainGroupType', DOMAIN_GROUP_TYPE_VALUES);

// ── Bot profile enums ─────────────────────────────────
export const botStatus = pgEnum('BotStatus', BOT_STATUS_VALUES);
export const botRateLimitTier = pgEnum('BotRateLimitTier', BOT_RATE_LIMIT_TIER_VALUES);

// ── TC register enums ─────────────────────────────────
export const tcStatus = pgEnum('TcStatus', TC_STATUS_VALUES);

// ── Certificate template enums ───────────────────────
export const certificateTemplateType = pgEnum(
  'CertificateTemplateType',
  CERTIFICATE_TEMPLATE_TYPE_VALUES,
);

// ── User document enums ──────────────────────────────
export const userDocumentType = pgEnum('UserDocumentType', USER_DOCUMENT_TYPE_VALUES);

// ── Student academic enums ───────────────────────────
export const promotionStatus = pgEnum('PromotionStatus', PROMOTION_STATUS_VALUES);

// ── Staff qualification enums ────────────────────────
export const qualificationType = pgEnum('QualificationType', QUALIFICATION_TYPE_VALUES);

// ── Bot type enums ───────────────────────────────────
export const botType = pgEnum('BotType', BOT_TYPE_VALUES);

// ── Notification domain enums ────────────────────────
export const notificationChannel = pgEnum('NotificationChannel', NOTIFICATION_CHANNEL_VALUES);
export const notificationDeliveryStatus = pgEnum(
  'NotificationDeliveryStatus',
  NOTIFICATION_DELIVERY_STATUS_VALUES,
);
export const devicePlatform = pgEnum('DevicePlatform', DEVICE_PLATFORM_VALUES);
export const messagingSenderStatus = pgEnum(
  'MessagingSenderStatus',
  MESSAGING_SENDER_STATUS_VALUES,
);
export const messageTemplateStatus = pgEnum(
  'MessageTemplateStatus',
  MESSAGE_TEMPLATE_STATUS_VALUES,
);
