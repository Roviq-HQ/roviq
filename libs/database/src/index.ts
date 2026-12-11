export { BaseRepository } from './base-repository.ts';
export { ROVIQ_DIRECT_RESELLER_ID, SYSTEM_RESELLER_NAME, SYSTEM_USER_ID } from './constants.ts';
export { DatabaseModule } from './database.module.ts';
export { escapeLikePattern, i18nDisplay, i18nLocaleEquals, i18nNameSearch } from './i18n.ts';
export {
  createDefaultCertificateTemplates,
  DEFAULT_CERTIFICATE_TEMPLATES,
} from './institute-default-certificate-templates.ts';
export { refreshInstituteDefaultRoles } from './institute-default-roles.ts';
export { RoviqDrizzleLogger } from './logger.ts';
export {
  GUARDIAN_PROFILE_COLUMNS,
  namedColumns,
  STAFF_PROFILE_COLUMNS,
  STUDENT_PROFILE_COLUMNS,
  USER_DOCUMENT_COLUMNS,
} from './named-columns.ts';
export {
  mapUniqueViolation,
  pgErrorCode,
  type UniqueViolationErrors,
  uniqueViolationConstraint,
} from './pg-errors.ts';
export { holdPlatformSenderLock, PLATFORM_SENDER_LOCK_WAIT_MS } from './platform-sender-lock.ts';
export { createDrizzleDb, DRIZZLE_DB, type DrizzleDB } from './providers.ts';
export {
  provisionResellerSystemRoles,
  RESELLER_SYSTEM_ROLE_ABILITIES,
  RESELLER_SYSTEM_ROLE_NAMES,
  type ResellerSystemRoleName,
} from './reseller-system-roles.ts';
export { numericTextOrder, ROLL_NUMBER_UNIQUE_INDEX } from './roll-number.ts';
export {
  roviqAdmin,
  roviqApp,
  roviqReseller,
  roviqUser,
  selfPolicies,
  tenantPolicies,
} from './schema/common/rls-policies.ts';
export * from './schema/index.ts';
export { relations } from './schema/relations.ts';
export {
  admissionSeriesName,
  formatSequenceValue,
  LEGACY_ADMISSION_SEQUENCE,
  MAX_SEQUENCE_VALUE,
  parseSequenceValue,
  resolveAdmissionPrefix,
  resolveAdmissionYear,
  sequenceLiteralPrefix,
} from './sequences/admission-number.ts';
export { notDeleted, restoreDeleted, softDelete } from './soft-delete.ts';
export { isValidTenantId } from './tenant-context.ts';
export {
  mkAdminCtx,
  mkInstituteCtx,
  mkResellerCtx,
  type OwnAccountAccess,
  withAdmin,
  withReseller,
  withTenant,
  withUser,
} from './tenant-db.ts';
