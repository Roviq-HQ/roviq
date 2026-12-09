import hiAcademics from '../../messages/hi/academics.json';
import hiAcademicYears from '../../messages/hi/academicYears.json';
import hiAccount from '../../messages/hi/account.json';
import hiAdminAttendance from '../../messages/hi/adminAttendance.json';
import hiAdminInstitutes from '../../messages/hi/adminInstitutes.json';
import hiAdminMonitoring from '../../messages/hi/adminMonitoring.json';
import hiAdminResellers from '../../messages/hi/adminResellers.json';
import hiAdminUsers from '../../messages/hi/adminUsers.json';
import hiAdmission from '../../messages/hi/admission.json';
import hiAttendance from '../../messages/hi/attendance.json';
import hiAuditLogs from '../../messages/hi/auditLogs.json';
import hiAuth from '../../messages/hi/auth.json';
import hiBilling from '../../messages/hi/billing.json';
import hiCertificates from '../../messages/hi/certificates.json';
import hiCommon from '../../messages/hi/common.json';
import hiConsent from '../../messages/hi/consent.json';
import hiDashboard from '../../messages/hi/dashboard.json';
import hiDataErasure from '../../messages/hi/dataErasure.json';
import hiDataRetention from '../../messages/hi/dataRetention.json';
import hiDeletedRecords from '../../messages/hi/deletedRecords.json';
import hiDlq from '../../messages/hi/dlq.json';
import hiError from '../../messages/hi/error.json';
import hiExaminations from '../../messages/hi/examinations.json';
import hiFeatures from '../../messages/hi/features.json';
import hiFileUpload from '../../messages/hi/fileUpload.json';
import hiGeography from '../../messages/hi/geography.json';
import hiGroups from '../../messages/hi/groups.json';
import hiGuardians from '../../messages/hi/guardians.json';
import hiHoliday from '../../messages/hi/holiday.json';
import hiImpersonation from '../../messages/hi/impersonation.json';
import hiImpersonationSessions from '../../messages/hi/impersonationSessions.json';
import hiInstituteBilling from '../../messages/hi/instituteBilling.json';
import hiInstituteGroups from '../../messages/hi/instituteGroups.json';
import hiInstituteSettings from '../../messages/hi/instituteSettings.json';
import hiLeave from '../../messages/hi/leave.json';
import hiLiveUpdates from '../../messages/hi/liveUpdates.json';
import hiLocale from '../../messages/hi/locale.json';
import hiNav from '../../messages/hi/nav.json';
import hiNotificationDelivery from '../../messages/hi/notificationDelivery.json';
import hiNotificationInbox from '../../messages/hi/notificationInbox.json';
import hiNotifications from '../../messages/hi/notifications.json';
import hiObservability from '../../messages/hi/observability.json';
import hiPeopleLinks from '../../messages/hi/peopleLinks.json';
import hiPrivacyConcerns from '../../messages/hi/privacyConcerns.json';
import hiPrivacyNotice from '../../messages/hi/privacyNotice.json';
import hiProfile from '../../messages/hi/profile.json';
import hiResellerInstitutes from '../../messages/hi/resellerInstitutes.json';
import hiResellerSettings from '../../messages/hi/resellerSettings.json';
import hiResellerTeam from '../../messages/hi/resellerTeam.json';
import hiRoles from '../../messages/hi/roles.json';
import hiSelectInstitute from '../../messages/hi/selectInstitute.json';
import hiSessions from '../../messages/hi/sessions.json';
import hiSettings from '../../messages/hi/settings.json';
import hiSignInDetails from '../../messages/hi/signInDetails.json';
import hiStaff from '../../messages/hi/staff.json';
import hiStudentIdentifiers from '../../messages/hi/studentIdentifiers.json';
import hiStudentImport from '../../messages/hi/studentImport.json';
import hiStudents from '../../messages/hi/students.json';
import hiTimetable from '../../messages/hi/timetable.json';

export const messages = {
  academicYears: hiAcademicYears,
  academics: hiAcademics,
  account: hiAccount,
  attendance: hiAttendance,
  adminAttendance: hiAdminAttendance,
  adminInstitutes: hiAdminInstitutes,
  adminMonitoring: hiAdminMonitoring,
  adminResellers: hiAdminResellers,
  adminUsers: hiAdminUsers,
  admission: hiAdmission,
  auditLogs: hiAuditLogs,
  auth: hiAuth,
  billing: hiBilling,
  certificates: hiCertificates,
  common: hiCommon,
  consent: hiConsent,
  dashboard: hiDashboard,
  dataErasure: hiDataErasure,
  dataRetention: hiDataRetention,
  deletedRecords: hiDeletedRecords,
  peopleLinks: hiPeopleLinks,
  signInDetails: hiSignInDetails,
  dlq: hiDlq,
  error: hiError,
  examinations: hiExaminations,
  features: hiFeatures,
  fileUpload: hiFileUpload,
  geography: hiGeography,
  groups: hiGroups,
  guardians: hiGuardians,
  holiday: hiHoliday,
  impersonation: hiImpersonation,
  impersonationSessions: hiImpersonationSessions,
  instituteBilling: hiInstituteBilling,
  instituteGroups: hiInstituteGroups,
  instituteSettings: hiInstituteSettings,
  leave: hiLeave,
  liveUpdates: hiLiveUpdates,
  locale: hiLocale,
  nav: hiNav,
  notificationDelivery: hiNotificationDelivery,
  notificationInbox: hiNotificationInbox,
  notifications: hiNotifications,
  observability: hiObservability,
  privacyConcerns: hiPrivacyConcerns,
  privacyNotice: hiPrivacyNotice,
  profile: hiProfile,
  resellerInstitutes: hiResellerInstitutes,
  resellerSettings: hiResellerSettings,
  resellerTeam: hiResellerTeam,
  roles: hiRoles,
  selectInstitute: hiSelectInstitute,
  sessions: hiSessions,
  settings: hiSettings,
  staff: hiStaff,
  studentIdentifiers: hiStudentIdentifiers,
  students: hiStudents,
  studentImport: hiStudentImport,
  timetable: hiTimetable,
} as const;
