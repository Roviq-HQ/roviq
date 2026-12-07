export { BaseRepository } from './base-repository';
export { ROVIQ_DIRECT_RESELLER_ID, SYSTEM_USER_ID } from './constants';
export { DatabaseModule } from './database.module';
export { escapeLikePattern, i18nDisplay, i18nLocaleEquals, i18nNameSearch } from './i18n';
export {
  createDefaultCertificateTemplates,
  DEFAULT_CERTIFICATE_TEMPLATES,
} from './institute-default-certificate-templates';
export { refreshInstituteDefaultRoles } from './institute-default-roles';
export { RoviqDrizzleLogger } from './logger';
export {
  GUARDIAN_PROFILE_COLUMNS,
  namedColumns,
  STAFF_PROFILE_COLUMNS,
  STUDENT_PROFILE_COLUMNS,
  USER_DOCUMENT_COLUMNS,
} from './named-columns';
export {
  mapUniqueViolation,
  pgErrorCode,
  type UniqueViolationErrors,
  uniqueViolationConstraint,
} from './pg-errors';
export { holdPlatformSenderLock, PLATFORM_SENDER_LOCK_WAIT_MS } from './platform-sender-lock';
export { createDrizzleDb, DRIZZLE_DB, type DrizzleDB } from './providers';
export {
  provisionResellerSystemRoles,
  RESELLER_SYSTEM_ROLE_ABILITIES,
  RESELLER_SYSTEM_ROLE_NAMES,
  type ResellerSystemRoleName,
} from './reseller-system-roles';
export { numericTextOrder, ROLL_NUMBER_UNIQUE_INDEX } from './roll-number';
export * from './schema';
export {
  roviqAdmin,
  roviqApp,
  roviqReseller,
  roviqUser,
  selfPolicies,
  tenantPolicies,
} from './schema/common/rls-policies';
export { relations } from './schema/relations';
export {
  admissionSeriesName,
  formatSequenceValue,
  LEGACY_ADMISSION_SEQUENCE,
  MAX_SEQUENCE_VALUE,
  parseSequenceValue,
  resolveAdmissionPrefix,
  resolveAdmissionYear,
  sequenceLiteralPrefix,
} from './sequences/admission-number';
export { notDeleted, restoreDeleted, softDelete } from './soft-delete';
export { isValidTenantId } from './tenant-context';
export {
  mkAdminCtx,
  mkInstituteCtx,
  mkResellerCtx,
  type OwnAccountAccess,
  withAdmin,
  withReseller,
  withTenant,
  withUser,
} from './tenant-db';
