import type { HelpSources } from '@roviq/ui';
import type { instituteConfigHelp } from './institute-config.help';

export const instituteConfigHelpSources = {
  attendanceType: [
    'apps/api-gateway/src/institute/attendance/attendance.service.ts',
    'apps/web/src/app/[locale]/admin/(dashboard)/institutes/_components/config-display.tsx',
  ],
  shifts: [
    'apps/api-gateway/src/institute/management/repositories/institute.drizzle-repository.ts',
    'apps/web/src/app/[locale]/admin/(dashboard)/institutes/_components/config-display.tsx',
  ],
  gradingSystem: [
    'apps/api-gateway/src/institute/management/repositories/institute.drizzle-repository.ts',
  ],
  optimalStrength: [
    'apps/api-gateway/src/institute/student/student-academic.service.ts#StudentAcademicService.enroll',
    'apps/api-gateway/src/institute/student/section-norms.ts#sectionCapacityWarning',
    'apps/api-gateway/src/institute/student/repositories/section-strength.ts#lockSectionForPlacement',
    'apps/api-gateway/src/institute/student/repositories/section-strength.ts#lockStudentSections',
    'apps/api-gateway/src/institute/student/repositories/admit-student.ts#admitStudent',
    'apps/notification-service/src/listeners/section.listener.ts#SectionListener.handleCapacityWarning',
    'apps/notification-service/src/repositories/recipient-read.drizzle-repository.ts#RecipientReadDrizzleRepository.findSectionCapacityAudience',
  ],
  hardMax: [
    'apps/api-gateway/src/institute/student/section-norms.ts#capacityOverrideReason',
    'apps/api-gateway/src/institute/student/repositories/admit-student.ts#admitStudent',
    'apps/api-gateway/src/institute/student/workflows/bulk-student-import.activities.ts#rowFailure',
    'apps/api-gateway/src/institute/admission/workflows/student-admission.activities.ts',
    'apps/api-gateway/src/institute/admission/admission.service.ts#AdmissionService.approveAndEnroll',
    'apps/api-gateway/src/institute/student/repositories/section-strength.ts#lockStudentSections',
    'apps/api-gateway/src/institute/academic-year/academic-year.service.ts#AcademicYearService.previewRollover',
  ],
  exemptionAllowed: [
    'apps/api-gateway/src/institute/student/section-norms.ts#capacityOverrideReason',
  ],
  tcClearanceDepartments: [
    'apps/api-gateway/src/institute/certificate/workflows/tc-issuance.activities.ts',
    'apps/api-gateway/src/institute/certificate/certificate.service.ts#CertificateService.recordTcClearance',
    'apps/api-gateway/src/institute/certificate/certificate.service.ts#CertificateService.overrideTcClearance',
  ],
} satisfies HelpSources<typeof instituteConfigHelp>;
