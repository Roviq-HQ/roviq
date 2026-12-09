/**
 * Heavy entry point for `@roviq/testing/integration`.
 *
 * This barrel is for INTEGRATION tests that boot a real NestJS app. It pulls
 * in supertest, Drizzle, @node-rs/argon2, and the NestJS testing module. Do
 * NOT import from here inside a unit test — use `@roviq/testing` instead.
 */

// Re-export createMock for convenience.
export { createMock } from '@golevelup/ts-vitest';
// Serializes specs that create the one platform messaging sender
export { holdPlatformSenderLock, PLATFORM_SENDER_LOCK_WAIT_MS } from '@roviq/database';
// Re-export token factories so integration tests only need one import.
export {
  createImpersonationToken,
  createInstituteToken,
  createPlatformToken,
  createResellerToken,
  signedInAs,
} from '../token-factories.ts';
// Test data factories — create fresh institutes/resellers per suite.
export {
  type CreateTestGrievanceOptions,
  type CreateTestInstituteOptions,
  type CreateTestPrivacyNoticeOptions,
  cleanupTestInstitute,
  cleanupTestReseller,
  cleanupTestTeacher,
  createEveryDayTimetables,
  createTestGrievance,
  createTestInstitute,
  createTestPrivacyNotice,
  createTestReseller,
  createTestTeacher,
  RESELLER_DIRECT_ID,
  type TestGrievance,
  type TestInstitute,
  type TestReseller,
  type TestTeacher,
} from './data-factories.ts';
// supertest GraphQL helper
export {
  type GqlError,
  type GqlRequestOptions,
  type GqlResponse,
  gqlRequest,
} from './gql-request.ts';
// Redis fake that stores values
export { createInMemoryRedis } from './in-memory-redis.ts';
// NestJS integration app bootstrapper
export {
  createIntegrationApp,
  createIntegrationAppWithNats,
  type IntegrationAppOptions,
  type IntegrationAppResult,
} from './integration-app.ts';
// Async polling helpers
export { type AuditLogQuery, waitForAuditLog, waitForCondition } from './polling.ts';
// A foreign id must answer exactly like an id of no row.
export {
  type ComparableAnswer,
  idOfNoRow,
  requestSameAsMissing,
  rootFieldOf,
  type SameAsMissingResult,
} from './same-as-missing.ts';
// Test-env defaults — callers rarely need this directly; createIntegrationApp
// invokes it automatically before Test.createTestingModule is built.
export {
  disableTemporalWorkers,
  setupTestEnv,
  TEMPORAL_WORKER_FLAGS,
  type TemporalWorkerFlag,
} from './test-env.ts';
