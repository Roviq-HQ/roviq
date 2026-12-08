import assert from 'node:assert';
/**
 * Unit tests for TC issuance (ROV-161).
 *
 * Tests:
 * 1. TC data snapshot populates all 20 CBSE fields
 * 2. What the accounts clearance prints as fees paid
 * 3. Status transitions: requested → clearance_pending → ... → issued
 * 4. dateToWords conversion
 * 5. Student status updated to transferred_out after issuance
 */

import { GuardianRelationship } from '@roviq/common-types';
import type { DrizzleDB } from '@roviq/database';
import { createMock } from '@roviq/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CbseTcData } from '../workflows/tc-issuance.types.ts';

// ── Sequential result queue (same pattern as guardian tests) ──

const resultQueue: unknown[] = [];
let queueIndex = 0;

function queueResult(result: unknown) {
  resultQueue.push(result);
}

function resetQueue() {
  resultQueue.length = 0;
  queueIndex = 0;
}

function nextResult(): unknown {
  const result = resultQueue[queueIndex] ?? [];
  queueIndex++;
  return result;
}

function createMockTx() {
  const terminal = vi.fn(() => Promise.resolve(nextResult()));
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'limit' || prop === 'returning') return terminal;
        if (prop === 'then') {
          return (resolve: (v: unknown) => void) => resolve(nextResult());
        }
        if (prop === 'execute') return vi.fn(() => Promise.resolve({ rows: [nextResult()] }));
        return vi.fn(() => createMockTx());
      },
    },
  );
}

async function mockWithContext(_db: unknown, ...args: unknown[]) {
  const fn = args[args.length - 1] as (tx: unknown) => Promise<unknown>;
  return fn(createMockTx());
}

vi.mock('@roviq/database', () => ({
  DRIZZLE_DB: Symbol('DRIZZLE_DB'),
  withAdmin: vi.fn(mockWithContext),
  withTenant: vi.fn(mockWithContext),
  tcRegister: {
    id: 'id',
    status: 'status',
    clearances: 'clearances',
    reason: 'reason',
    tcData: 'tc_data',
  },
  studentProfiles: {
    id: 'id',
    academicStatus: 'academic_status',
    userId: 'user_id',
    socialCategory: 'social_category',
    isRteAdmitted: 'is_rte_admitted',
    admissionNumber: 'admission_number',
  },
  userProfiles: {
    userId: 'user_id',
    firstName: 'first_name',
    lastName: 'last_name',
    dateOfBirth: 'date_of_birth',
    nationality: 'nationality',
  },
  studentGuardianLinks: {
    studentProfileId: 'student_profile_id',
    guardianProfileId: 'guardian_profile_id',
    relationship: 'relationship',
  },
  guardianProfiles: { id: 'id', userId: 'user_id' },
  studentAcademics: {
    studentProfileId: 'student_profile_id',
    promotionStatus: 'promotion_status',
    standardId: 'standard_id',
    classRoles: 'class_roles',
  },
  tenantSequences: {},
  academicYearsLive: { __tableName: 'academicYearsLive' },
  admissionApplicationsLive: { __tableName: 'admissionApplicationsLive' },
  attendanceEntriesLive: { __tableName: 'attendanceEntriesLive' },
  attendanceSessionsLive: { __tableName: 'attendanceSessionsLive' },
  botProfilesLive: { __tableName: 'botProfilesLive' },
  enquiriesLive: { __tableName: 'enquiriesLive' },
  groupsLive: { __tableName: 'groupsLive' },
  guardianProfilesLive: { __tableName: 'guardianProfilesLive' },
  holidaysLive: { __tableName: 'holidaysLive' },
  instituteAffiliationsLive: { __tableName: 'instituteAffiliationsLive' },
  instituteBrandingLive: { __tableName: 'instituteBrandingLive' },
  instituteConfigsLive: { __tableName: 'instituteConfigsLive' },
  instituteGroupBrandingLive: { __tableName: 'instituteGroupBrandingLive' },
  instituteIdentifiersLive: { __tableName: 'instituteIdentifiersLive' },
  institutesLive: { __tableName: 'institutesLive' },
  issuedCertificatesLive: { __tableName: 'issuedCertificatesLive' },
  leavesLive: { __tableName: 'leavesLive' },
  membershipsLive: { __tableName: 'membershipsLive' },
  rolesLive: { __tableName: 'rolesLive' },
  sectionSubjectsLive: { __tableName: 'sectionSubjectsLive' },
  sectionsLive: { __tableName: 'sectionsLive' },
  staffProfilesLive: { __tableName: 'staffProfilesLive' },
  standardSubjectsLive: { __tableName: 'standardSubjectsLive' },
  standardsLive: { __tableName: 'standardsLive' },
  studentAcademicsLive: { __tableName: 'studentAcademicsLive' },
  studentProfilesLive: { __tableName: 'studentProfilesLive' },
  subjectsLive: { __tableName: 'subjectsLive' },
  tcRegisterLive: { __tableName: 'tcRegisterLive' },
  mkInstituteCtx: (tenantId: string) => ({
    _scope: 'institute',
    scope: 'institute',
    tenantId,
    userId: 'u',
    membershipId: 'm',
    roleId: 'r',
    type: 'access',
  }),
  mkResellerCtx: (resellerId: string) => ({
    _scope: 'reseller',
    scope: 'reseller',
    resellerId,
    userId: 'u',
    membershipId: 'm',
    roleId: 'r',
    type: 'access',
  }),
  mkAdminCtx: () => ({
    _scope: 'platform',
    scope: 'platform',
    userId: 'u',
    membershipId: 'm',
    roleId: 'r',
    type: 'access',
  }),
  usersLive: { __tableName: 'usersLive' },
  refreshTokensLive: { __tableName: 'refreshTokensLive' },
  phoneNumbersLive: { __tableName: 'phoneNumbersLive' },
  authProvidersLive: { __tableName: 'authProvidersLive' },
  platformMembershipsLive: { __tableName: 'platformMembershipsLive' },
  resellerMembershipsLive: { __tableName: 'resellerMembershipsLive' },
  groupMembershipsLive: { __tableName: 'groupMembershipsLive' },
  userProfilesLive: {
    userId: 'user_id',
    firstName: 'first_name',
    lastName: 'last_name',
    dateOfBirth: 'date_of_birth',
    nationality: 'nationality',
  },
  tenantUserProfilesLive: {
    tenantId: 'tenant_id',
    userId: 'user_id',
    firstName: 'first_name',
    lastName: 'last_name',
    dateOfBirth: 'date_of_birth',
    nationality: 'nationality',
  },
  userAddressesLive: { __tableName: 'userAddressesLive' },
  userDocumentsLive: { __tableName: 'userDocumentsLive' },
  userIdentifiersLive: { __tableName: 'userIdentifiersLive' },
  studentGuardianLinksLive: {
    studentProfileId: 'student_profile_id',
    guardianProfileId: 'guardian_profile_id',
    relationship: 'relationship',
  },
  staffQualificationsLive: { __tableName: 'staffQualificationsLive' },
  privacyNoticesLive: { __tableName: 'privacyNoticesLive' },
  certificateTemplatesLive: { __tableName: 'certificateTemplatesLive' },
  applicationDocumentsLive: { __tableName: 'applicationDocumentsLive' },
  groupRulesLive: { __tableName: 'groupRulesLive' },
  groupMembersLive: { __tableName: 'groupMembersLive' },
  groupChildrenLive: { __tableName: 'groupChildrenLive' },
}));

vi.mock('drizzle-orm', () => ({
  and: vi.fn((...args: unknown[]) => args),
  asc: vi.fn((a: unknown) => a),
  eq: vi.fn((a: unknown, b: unknown) => [a, b]),
  inArray: vi.fn((a: unknown, b: unknown) => [a, b]),
  sql: Object.assign(vi.fn(), { raw: vi.fn() }),
}));

const record = vi.hoisted(() => ({
  classSubjects: vi.fn(),
  lastPublishedExam: vi.fn(),
  attendanceDays: vi.fn(),
}));
vi.mock('../repositories/class-subjects.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../repositories/class-subjects.ts')>()),
  classSubjects: record.classSubjects,
}));
vi.mock('../repositories/student-academic-record.ts', () => ({
  lastPublishedExam: record.lastPublishedExam,
  attendanceDays: record.attendanceDays,
}));

describe('TC Data Snapshot — All 20 CBSE Fields', () => {
  let activities: Awaited<
    ReturnType<typeof import('../workflows/tc-issuance.activities.ts').createTCIssuanceActivities>
  >;

  beforeEach(async () => {
    vi.clearAllMocks();
    resetQueue();
    record.classSubjects.mockResolvedValue({ standard: [], section: [] });
    record.lastPublishedExam.mockResolvedValue(null);
    record.attendanceDays.mockResolvedValue({ working: 0, present: 0 });

    const { createTCIssuanceActivities } = await import('../workflows/tc-issuance.activities.ts');
    activities = createTCIssuanceActivities(createMock<DrizzleDB>());
  });

  it('populateTcData returns all 20 CBSE fields', async () => {
    // Queue results in order of DB calls within populateTcData:
    // 1. student_profile select
    queueResult([
      {
        id: 'sp1',
        userId: 'u1',
        socialCategory: 'obc',
        isRteAdmitted: false,
        admissionNumber: '2025/0001',
        admissionDate: '2020-04-01',
        admissionClass: 'Class 1',
        caste: 'Yadav',
        dateOfLeaving: null,
      },
    ]);
    // 2. user_profile select — firstName/lastName migrated to i18nText jsonb
    // (Record<string, string>); the export pipeline picks the `en` value via
    // a small resolver helper, so the fixture must mirror the new shape.
    queueResult([
      {
        firstName: { en: 'Arjun' },
        lastName: { en: 'Kumar' },
        dateOfBirth: '2010-04-15',
        gender: 'male',
        nationality: 'Indian',
      },
    ]);
    // 3. guardian links JOIN — same i18nText shape on the joined name fields
    queueResult([
      {
        relationship: GuardianRelationship.FATHER,
        firstName: { en: 'Suresh' },
        lastName: { en: 'Kumar' },
      },
      {
        relationship: GuardianRelationship.MOTHER,
        firstName: { en: 'Sunita' },
        lastName: { en: 'Devi' },
      },
    ]);
    // 4. student_academics joined to standards, oldest academic year first
    queueResult([
      { promotionStatus: 'PROMOTED', standardName: { en: 'Class 5' }, classRoles: [] },
      {
        promotionStatus: 'PROMOTED',
        standardName: { en: 'Class 6', hi: 'कक्षा 6' },
        classRoles: ['class_monitor'],
      },
    ]);
    // 5. tc_register select (reason + clearances)
    queueResult([
      {
        reason: 'Transfer to another city',
        clearances: { ACCOUNTS: { cleared: true, by: 'accountant-1' } },
      },
    ]);
    // 6. tc_register update (persist snapshot) — returns void-like
    queueResult([{ id: 'tc-1' }]);

    const result = await activities.populateTcData('tenant-1', 'tc-1', 'sp1');
    assert(result);
    const tc = result.tcData;

    // ── Verify all 20 CBSE fields ─────────────────────
    // 1. Student name
    expect(tc.studentName).toBe('Arjun Kumar');
    // 2. Mother's name
    expect(tc.motherName).toBe('Sunita Devi');
    // 3. Father's/Guardian's name
    expect(tc.fatherOrGuardianName).toBe('Suresh Kumar');
    // 4. Nationality
    expect(tc.nationality).toBe('Indian');
    // 5. Social category
    expect(tc.socialCategory).toBe('obc');
    // 6. DOB figures
    expect(tc.dateOfBirthFigures).toBe('2010-04-15');
    // 6b. DOB words
    expect(tc.dateOfBirthWords).toContain('April');
    expect(tc.dateOfBirthWords).toContain('Two Thousand');
    // 7. Whether failed
    expect(tc.whetherFailed).toBe('No');
    // 8. Subjects studied
    expect(tc.subjectsStudied).toBe('As per institute records');
    // 9. Class last studied: the latest year's standard, by its English name
    expect(tc.classLastStudied).toBe('Class 6');
    // 10. Last exam result
    expect(tc.lastExamResult).toBe('As per institute records');
    // 11. Qualified for promotion
    expect(tc.qualifiedForPromotion).toBe('Yes');
    // 12. Fees paid
    expect(tc.feesPaidUpTo).toBe('Yes');
    // 13. Fee concession
    expect(tc.feeConcession).toBe('None');
    // 14. NCC/Scout
    expect(tc.nccScoutGuide).toBeDefined();
    // 15. Date of leaving
    expect(tc.dateOfLeaving).toBeTruthy();
    // 16. Reason
    expect(tc.reasonForLeaving).toBe('Transfer to another city');
    // 17a. Working days
    expect(tc.totalWorkingDays).toBe('As per institute records');
    // 17b. Present days
    expect(tc.totalPresentDays).toBe('As per institute records');
    // 18. General conduct
    expect(tc.generalConduct).toBeTruthy();
    // 19. Remarks
    expect(tc.remarks).toBeDefined();
    // 20. Date of issue (null until Step 5)
    expect(tc.dateOfIssue).toBeNull();

    // Verify ALL 20 field keys exist
    const allKeys: Extract<keyof CbseTcData, string>[] = [
      'studentName',
      'motherName',
      'fatherOrGuardianName',
      'nationality',
      'socialCategory',
      'dateOfBirthFigures',
      'dateOfBirthWords',
      'whetherFailed',
      'subjectsStudied',
      'classLastStudied',
      'lastExamResult',
      'qualifiedForPromotion',
      'feesPaidUpTo',
      'feeConcession',
      'nccScoutGuide',
      'dateOfLeaving',
      'reasonForLeaving',
      'totalWorkingDays',
      'totalPresentDays',
      'generalConduct',
      'remarks',
      'dateOfIssue',
    ];
    for (const key of allKeys) {
      expect(tc).toHaveProperty(key);
    }
    // 22 keys total (20 fields + DOB words as 6b + remarks as 19 = 22 properties)
    expect(Object.keys(tc).length).toBe(22);
  });

  it('whetherFailed correctly reports detention count', async () => {
    queueResult([{ id: 'sp1', userId: 'u1', socialCategory: 'general', isRteAdmitted: false }]);
    queueResult([
      {
        firstName: { en: 'Test' },
        lastName: { en: 'Student' },
        dateOfBirth: '2010-01-01',
        nationality: 'Indian',
      },
    ]);
    queueResult([]); // no guardians
    // 2 detentions
    queueResult([
      { promotionStatus: 'DETAINED', standardName: { en: 'Class 5' }, classRoles: [] },
      { promotionStatus: 'DETAINED', standardName: { en: 'Class 5' }, classRoles: [] },
      { promotionStatus: 'PROMOTED', standardName: { en: 'Class 6' }, classRoles: [] },
    ]);
    queueResult([{ reason: 'Transfer', clearances: {} }]);
    queueResult([{ id: 'tc-1' }]);

    const result = await activities.populateTcData('tenant-1', 'tc-1', 'sp1');
    assert(result);
    expect(result.tcData.whetherFailed).toBe('Yes, twice');
  });

  it('RTE student gets fee concession noted', async () => {
    queueResult([{ id: 'sp1', userId: 'u1', socialCategory: 'ews', isRteAdmitted: true }]);
    queueResult([
      {
        firstName: { en: 'Riya' },
        lastName: null,
        dateOfBirth: null,
        nationality: 'Indian',
      },
    ]);
    queueResult([]);
    queueResult([]);
    queueResult([{ reason: 'Transfer', clearances: {} }]);
    queueResult([{ id: 'tc-1' }]);

    const result = await activities.populateTcData('tenant-1', 'tc-1', 'sp1');
    assert(result);
    expect(result.tcData.feeConcession).toContain('RTE');
    // No academic record: no class to print
    expect(result.tcData.classLastStudied).toBeNull();
  });
});

describe('Fees paid on the TC (field 12)', () => {
  beforeEach(() => {
    resetQueue();
    record.classSubjects.mockResolvedValue({ standard: [], section: [] });
    record.lastPublishedExam.mockResolvedValue(null);
    record.attendanceDays.mockResolvedValue({ working: 0, present: 0 });
  });

  async function feesPaidWith(clearances: Record<string, unknown>) {
    const { createTCIssuanceActivities } = await import('../workflows/tc-issuance.activities.ts');
    const activities = createTCIssuanceActivities(createMock<DrizzleDB>());
    queueResult([{ id: 'sp1', userId: 'u1', socialCategory: 'GENERAL', isRteAdmitted: false }]);
    queueResult([{ firstName: { en: 'Riya' }, lastName: null, dateOfBirth: null }]);
    queueResult([]);
    queueResult([]);
    queueResult([{ reason: 'Transfer', clearances }]);
    queueResult([{ id: 'tc-1' }]);
    const result = await activities.populateTcData('tenant-1', 'tc-1', 'sp1');
    assert(result);
    return result.tcData.feesPaidUpTo;
  }

  it('should not claim the fees are paid when the principal cleared accounts in its place', async () => {
    expect(
      await feesPaidWith({
        ACCOUNTS: { cleared: true, overridden: true, by: 'principal-1', notes: 'Hardship' },
      }),
    ).toBe('As per institute records');
  });

  it('should not claim the fees are paid when the institute asks no accounts clearance', async () => {
    expect(await feesPaidWith({ LIBRARY: { cleared: true, by: 'librarian-1' } })).toBe(
      'As per institute records',
    );
  });
});

describe('TC Status Transitions', () => {
  it('validateRequest throws if student not enrolled', async () => {
    resetQueue();
    const { createTCIssuanceActivities } = await import('../workflows/tc-issuance.activities.ts');
    const activities = createTCIssuanceActivities(createMock<DrizzleDB>());

    queueResult([{ academicStatus: 'transferred_out' }]); // student not enrolled

    await expect(activities.validateRequest('tenant-1', 'tc-1', 'sp1', false)).rejects.toThrow(
      'not enrolled',
    );
  });

  it('validateRequest throws if student not found', async () => {
    resetQueue();
    const { createTCIssuanceActivities } = await import('../workflows/tc-issuance.activities.ts');
    const activities = createTCIssuanceActivities(createMock<DrizzleDB>());

    queueResult([]); // student not found

    await expect(activities.validateRequest('tenant-1', 'tc-1', 'sp1', false)).rejects.toThrow(
      'not found',
    );
  });
});
