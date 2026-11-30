/**
 * ROV-173 compliance #6 (ROV-271): an approved request erases exactly what was fixed at approval,
 * with its files, and everything else stays.
 */
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuditEmitter } from '@roviq/audit';
import {
  type AcademicStatus,
  ERASED_PHONE,
  ERASED_TEXT,
  ERASURE_ROW_KEYS,
  ERASURE_STATE_OF_STATUS,
  type ErasureRowKey,
  type ErasureRows,
  erasureItemsFor,
  type FilePurpose,
  RECOMMENDED_ERASURE_ROWS,
  type UserDocumentType,
  type UserIdentifierType,
} from '@roviq/common-types';
import {
  academicYears,
  admissionApplications,
  applicationDocumentFiles,
  applicationDocuments,
  consentRecords,
  dataErasureRequests,
  enquiries,
  files,
  guardianProfiles,
  leaveFiles,
  leaves,
  memberships,
  notificationDeliveries,
  notifications,
  privacyNotices,
  standards,
  studentGuardianLinks,
  studentProfiles,
  tenantUserProfiles,
  userAddresses,
  userDocumentFiles,
  userDocuments,
  userIdentifiers,
  userProfiles,
} from '@roviq/database';
import type { EventBusService } from '@roviq/event-bus';
import { FakeStorageClient } from '@roviq/storage';
import {
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { and, count, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../../app/app.module';
import { insertOrRestoreMembership, restoreMembership } from '../../../auth/membership-lifecycle';
import { FilePurgeRepository } from '../../../files/file-purge.repository';
import { FileSweeper } from '../../../files/file-sweeper';
import { DataErasureRun } from '../data-erasure-run';
import { ERASERS } from '../erasers';
import { ErasureRepository } from '../erasure.repository';
import { createDataErasureActivities } from '../workflows/data-erasure.activities';
import { BY, type Child, erasureFixtures, type Family } from './erasure-fixtures';

const SECRET = 'Zubeida Erasure';
const EVERYTHING = Object.fromEntries(
  ERASURE_ROW_KEYS.map((key) => [key, { enrolled: true, left: true }]),
) as ErasureRows;

interface Home extends Family {
  fileIds: Record<string, string>;
  applicationId: string;
  enquiryId: string;
  noticeId: string;
}

describe('ROV-173 compliance #6: erasure run (ROV-271)', () => {
  let result: IntegrationAppResult;
  let inst: TestInstitute;
  let yearId: string;
  let standardId: string;
  let consentNoticeId: string;
  let storage: FakeStorageClient;
  let enabled: boolean;
  const emit = vi.fn<EventBusService['emit']>();
  const audit = vi.fn<AuditEmitter['emit']>(async () => {});
  const fx = erasureFixtures(() => result.db);

  async function setUp() {
    const made = await createTestInstitute(result.db);
    const ids = await fx.asAdmin(async (tx) => {
      const [year] = await tx
        .insert(academicYears)
        .values({
          tenantId: made.tenantId,
          label: '2026-27',
          startDate: '2026-04-01',
          endDate: '2027-03-31',
          isActive: true,
          status: 'ACTIVE',
          ...BY,
        })
        .returning({ id: academicYears.id });
      const [standard] = await tx
        .insert(standards)
        .values({
          tenantId: made.tenantId,
          academicYearId: year.id,
          name: { en: 'Class 1' },
          numericOrder: 1,
          level: 'PRIMARY',
          ...BY,
        })
        .returning({ id: standards.id });
      const [notice] = await tx
        .insert(privacyNotices)
        .values({
          tenantId: made.tenantId,
          noticeVersion: 0,
          language: 'en',
          content: 'Notice of the erasure specs.',
          isActive: false,
          ...BY,
        })
        .returning({ id: privacyNotices.id });
      return { yearId: year.id, standardId: standard.id, consentNoticeId: notice.id };
    });
    return { inst: made, ...ids };
  }

  async function addFile(
    purpose: FilePurpose,
    tenantId: string | null = inst.tenantId,
    subjectUserId: string | null = null,
  ) {
    const id = randomUUID();
    const objectKey = `erasure/${id}.pdf`;
    await fx.asAdmin((tx) =>
      tx.insert(files).values({
        id,
        tenantId,
        subjectUserId,
        visibility: 'PRIVATE',
        purpose,
        objectKey,
        originalName: `${SECRET}.pdf`,
        contentType: 'application/pdf',
        sizeBytes: 4,
        status: 'READY',
        uploadedBy: inst.userId,
        ...BY,
      }),
    );
    storage.simulateUpload('private', objectKey, Buffer.from('data'), 'application/pdf');
    return id;
  }
  const remainingFiles = async (ids: string[]) =>
    (
      await fx.asAdmin((tx) =>
        tx.select({ id: files.id }).from(files).where(inArray(files.id, ids)),
      )
    ).map((row) => row.id);

  const addDocument = async (
    userId: string,
    type: UserDocumentType,
    deletedAt: Date | null = null,
    tenantId = inst.tenantId,
  ) => {
    const fileId = await addFile('USER_DOCUMENT', tenantId, userId);
    await fx.asAdmin(async (tx) => {
      const [document] = await tx
        .insert(userDocuments)
        .values({ tenantId, userId, type, description: SECRET, deletedAt, ...BY })
        .returning({ id: userDocuments.id });
      await tx
        .insert(userDocumentFiles)
        .values({ tenantId, documentId: document.id, fileId, position: 0, deletedAt, ...BY });
    });
    return fileId;
  };

  const addIdentifier = (userId: string, type: UserIdentifierType, deletedAt: Date | null = null) =>
    fx.asAdmin((tx) =>
      tx.insert(userIdentifiers).values({
        tenantId: inst.tenantId,
        userId,
        type,
        ...(type === 'AADHAAR' || type === 'PAN'
          ? {
              valueEncrypted: Buffer.from('cipher'),
              valueHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
              valueMasked: 'XXXX',
            }
          : { valuePlain: randomUUID().slice(0, 12) }),
        deletedAt,
        ...BY,
      }),
    );

  const addAdmissionDocument = async (applicationId: string, type: string) => {
    const fileId = await addFile('APPLICATION_DOCUMENT');
    await fx.asAdmin(async (tx) => {
      const [document] = await tx
        .insert(applicationDocuments)
        .values({ tenantId: inst.tenantId, applicationId, type, rejectionReason: SECRET, ...BY })
        .returning({ id: applicationDocuments.id });
      await tx.insert(applicationDocumentFiles).values({
        tenantId: inst.tenantId,
        documentId: document.id,
        fileId,
        position: 0,
        ...BY,
      });
    });
    return fileId;
  };

  const addEnquiry = () =>
    fx.asAdmin(async (tx) => {
      const [row] = await tx
        .insert(enquiries)
        .values({
          tenantId: inst.tenantId,
          studentName: SECRET,
          parentName: SECRET,
          parentPhone: '9812345678',
          parentEmail: 'zubeida@erasure.test',
          notes: SECRET,
          classRequested: 'Class 1',
          status: 'ENROLLED',
          ...BY,
        })
        .returning({ id: enquiries.id });
      return row.id;
    });

  const addApplication = (extra: Partial<typeof admissionApplications.$inferInsert> = {}) =>
    fx.asAdmin(async (tx) => {
      const [row] = await tx
        .insert(admissionApplications)
        .values({
          tenantId: inst.tenantId,
          academicYearId: yearId,
          standardId,
          formData: { studentName: SECRET },
          status: 'ENROLLED',
          ...BY,
          ...extra,
        })
        .returning({ id: admissionApplications.id });
      return row.id;
    });

  const notify = (child: Child, membershipId: string | null) =>
    fx.asAdmin(async (tx) => {
      const [row] = await tx
        .insert(notifications)
        .values({
          scope: 'institute',
          tenantId: inst.tenantId,
          recipientUserId: child.userId,
          recipientMembershipId: membershipId,
          type: 'ATTENDANCE',
          title: { en: SECRET },
          body: { en: SECRET },
          data: { name: SECRET },
          ...BY,
        })
        .returning({ id: notifications.id });
      await tx.insert(notificationDeliveries).values({
        scope: 'institute',
        tenantId: inst.tenantId,
        notificationId: row.id,
        recipientUserId: child.userId,
        type: 'ATTENDANCE',
        channel: 'EMAIL',
        status: 'SENT',
      });
      return row.id;
    });

  /** A family with data in every row of the catalog, and in everything that is kept. */
  async function home(status: AcademicStatus = 'ENROLLED'): Promise<Home> {
    const made = await fx.family(inst, status);
    const { child } = made;
    const photo = await addFile('PROFILE_PHOTO');
    await fx.asAdmin((tx) =>
      tx
        .update(tenantUserProfiles)
        .set({
          profileImageFileId: photo,
          bloodGroup: 'O+',
          motherTongue: 'Hindi',
          religion: 'Kept religion',
          dateOfBirth: '2015-01-01',
        })
        .where(eq(tenantUserProfiles.userId, child.userId)),
    );
    await fx.asAdmin((tx) =>
      tx
        .update(studentProfiles)
        .set({ medicalInfo: { allergies: [SECRET] }, caste: 'Kept caste' })
        .where(eq(studentProfiles.id, child.id)),
    );
    const enquiryId = await addEnquiry();
    const applicationId = await addApplication({ enquiryId, studentProfileId: child.id });
    const leaveFile = await addFile('LEAVE_ATTACHMENT');
    await fx.asAdmin(async (tx) => {
      const [leave] = await tx
        .insert(leaves)
        .values({
          tenantId: inst.tenantId,
          userId: child.membershipId,
          startDate: '2026-05-01',
          endDate: '2026-05-02',
          type: 'MEDICAL',
          reason: SECRET,
          status: 'APPROVED',
          ...BY,
        })
        .returning({ id: leaves.id });
      await tx
        .insert(leaveFiles)
        .values({ tenantId: inst.tenantId, leaveId: leave.id, fileId: leaveFile, ...BY });
      await tx.insert(userAddresses).values({
        tenantId: inst.tenantId,
        userId: child.userId,
        type: 'CURRENT',
        line1: SECRET,
        city: 'Pune',
        state: 'MH',
        postalCode: '411001',
        ...BY,
      });
    });
    for (const type of ['AADHAAR', 'PASSPORT', 'APAAR', 'CBSE_REGISTRATION'] as const) {
      await addIdentifier(child.userId, type);
    }
    await addIdentifier(child.userId, 'PAN', new Date());
    const noticeId = await notify(child, child.membershipId);
    await fx.asAdmin((tx) =>
      tx.insert(consentRecords).values({
        tenantId: inst.tenantId,
        guardianProfileId: made.guardianProfileId,
        studentProfileId: child.id,
        purpose: 'PHOTO_VIDEO_MARKETING',
        isGranted: true,
        grantedAt: new Date(),
        privacyNoticeId: consentNoticeId,
      }),
    );
    return {
      ...made,
      applicationId,
      enquiryId,
      noticeId,
      fileIds: {
        photo,
        leave: leaveFile,
        passportPhoto: await addDocument(child.userId, 'PASSPORT_PHOTO'),
        removedPhoto: await addDocument(child.userId, 'FAMILY_PHOTO', new Date()),
        aadhaar: await addDocument(child.userId, 'AADHAAR_CARD'),
        income: await addDocument(child.userId, 'INCOME_CERTIFICATE'),
        birth: await addDocument(child.userId, 'BIRTH_CERTIFICATE'),
        incomingTc: await addDocument(child.userId, 'TC_INCOMING'),
        admissionPhoto: await addAdmissionDocument(applicationId, 'PASSPORT_PHOTO'),
        admissionAadhaar: await addAdmissionDocument(applicationId, 'AADHAAR_CARD'),
        admissionBirth: await addAdmissionDocument(applicationId, 'BIRTH_CERTIFICATE'),
      },
    };
  }

  /** A request approved with these rows, as the approval stores it. */
  async function approved(
    child: Child,
    by: { membershipId: string },
    rows: ErasureRows = RECOMMENDED_ERASURE_ROWS,
    status: AcademicStatus = 'ENROLLED',
    source: Pick<
      Partial<typeof dataErasureRequests.$inferInsert>,
      'channel' | 'guardianProfileId'
    > = {},
  ): Promise<string> {
    const state = ERASURE_STATE_OF_STATUS[status];
    return fx.asAdmin(async (tx) => {
      const [row] = await tx
        .insert(dataErasureRequests)
        .values({
          tenantId: inst.tenantId,
          studentProfileId: child.id,
          requestedByMembershipId: by.membershipId,
          channel: 'PORTAL',
          dueAt: new Date(Date.now() + 86_400_000),
          ...BY,
          ...source,
        })
        .returning({ id: dataErasureRequests.id });
      await tx
        .update(dataErasureRequests)
        .set({
          status: 'APPROVED',
          studentState: state,
          policyVersion: 1,
          eraseItems: erasureItemsFor(rows, state),
          decidedAt: new Date(),
          decidedByMembershipId: inst.membershipId,
        })
        .where(eq(dataErasureRequests.id, row.id));
      return row.id;
    });
  }

  const newRun = () =>
    new DataErasureRun({
      repo: new ErasureRepository(result.db),
      sweeper: new FileSweeper(
        new FilePurgeRepository(result.db, 'test:data-erasure'),
        storage,
        new Logger('ErasureTest'),
      ),
      eventBus: { emit },
      audit: { emit: audit },
      executionEnabled: () => enabled,
      logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

  /** The workflow's order, with the activities called directly. */
  async function run(requestId: string, tenantId = inst.tenantId) {
    const activities = createDataErasureActivities(newRun());
    const input = { tenantId, requestId };
    const info = await activities.beginErasure(input);
    if (!info) return null;
    for (const key of info.items) await activities.eraseItem(input, key);
    await activities.purgeErasedFiles(input);
    await activities.storeErasureResult(input);
    await activities.announceErasure(input);
    return info;
  }
  const reportOf = async (id: string) => {
    const { report } = await fx.requestRow(id);
    return (key: ErasureRowKey) => report?.items.find((item) => item.key === key);
  };

  const stored = async (made: Home) =>
    fx.asAdmin(async (tx) => {
      const { child } = made;
      const [profile] = await tx
        .select({
          firstName: tenantUserProfiles.firstName,
          photo: tenantUserProfiles.profileImageFileId,
          bloodGroup: tenantUserProfiles.bloodGroup,
          motherTongue: tenantUserProfiles.motherTongue,
          religion: tenantUserProfiles.religion,
          dateOfBirth: tenantUserProfiles.dateOfBirth,
        })
        .from(tenantUserProfiles)
        .where(eq(tenantUserProfiles.userId, child.userId));
      const [student] = await tx
        .select({
          admissionNumber: studentProfiles.admissionNumber,
          admissionDate: studentProfiles.admissionDate,
          caste: studentProfiles.caste,
          medical: studentProfiles.medicalInfo,
        })
        .from(studentProfiles)
        .where(eq(studentProfiles.id, child.id));
      const documents = await tx
        .select({ type: userDocuments.type })
        .from(userDocuments)
        .where(eq(userDocuments.userId, child.userId));
      const numbers = await tx
        .select({ type: userIdentifiers.type })
        .from(userIdentifiers)
        .where(eq(userIdentifiers.userId, child.userId));
      const [address] = await tx
        .select({ n: count() })
        .from(userAddresses)
        .where(eq(userAddresses.userId, child.userId));
      const [leave] = await tx
        .select({ reason: leaves.reason, status: leaves.status })
        .from(leaves)
        .where(eq(leaves.userId, child.membershipId));
      const [notice] = await tx
        .select({
          title: notifications.title,
          body: notifications.body,
          data: notifications.data,
          deletedAt: notifications.deletedAt,
        })
        .from(notifications)
        .where(eq(notifications.id, made.noticeId));
      const [delivery] = await tx
        .select({ n: count() })
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.notificationId, made.noticeId));
      const [application] = await tx
        .select({
          formData: admissionApplications.formData,
          erasedAt: admissionApplications.personalDataErasedAt,
          status: admissionApplications.status,
        })
        .from(admissionApplications)
        .where(eq(admissionApplications.id, made.applicationId));
      const [enquiry] = await tx
        .select({
          studentName: enquiries.studentName,
          parentPhone: enquiries.parentPhone,
          notes: enquiries.notes,
          status: enquiries.status,
        })
        .from(enquiries)
        .where(eq(enquiries.id, made.enquiryId));
      const [guardian] = await tx
        .select({
          occupation: guardianProfiles.occupation,
          organization: guardianProfiles.organization,
          designation: guardianProfiles.designation,
          annualIncome: guardianProfiles.annualIncome,
          educationLevel: guardianProfiles.educationLevel,
        })
        .from(guardianProfiles)
        .where(eq(guardianProfiles.id, made.guardianProfileId));
      return {
        profile,
        student,
        documents: documents.map((row) => row.type).sort(),
        numbers: numbers.map((row) => row.type).sort(),
        addresses: address.n,
        leave,
        notice,
        deliveries: delivery.n,
        application,
        enquiry,
        guardian,
      };
    });

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
  });
  afterAll(async () => {
    await result?.close();
  });
  beforeEach(async () => {
    storage = new FakeStorageClient();
    enabled = true;
    emit.mockReset();
    audit.mockReset().mockResolvedValue(undefined);
    ({ inst, yearId, standardId, consentNoticeId } = await setUp());
  });

  it('should erase the recommended rows of an enrolled student and keep the rest', async () => {
    const made = await home();
    const other = await home();
    const before = await stored(made);
    const othersBefore = await stored(other);
    const id = await approved(made.child, made);

    await run(id);

    const after = await stored(made);
    expect(after).toMatchObject({
      profile: { photo: null, bloodGroup: null, motherTongue: null },
      student: { medical: null },
      documents: ['BIRTH_CERTIFICATE', 'INCOME_CERTIFICATE', 'TC_INCOMING'],
      numbers: ['APAAR', 'CBSE_REGISTRATION'],
    });
    // Kept: the register, and what goes only after leaving.
    expect(after.profile).toMatchObject({
      firstName: before.profile.firstName,
      religion: 'Kept religion',
      dateOfBirth: '2015-01-01',
    });
    expect(after.student).toEqual({ ...before.student, medical: null });
    expect({ ...after, profile: 0, student: 0, documents: 0, numbers: 0 }).toEqual({
      ...before,
      profile: 0,
      student: 0,
      documents: 0,
      numbers: 0,
    });
    const f = made.fileIds;
    expect((await remainingFiles(Object.values(f))).sort()).toEqual(
      [f.leave, f.income, f.birth, f.incomingTc, f.admissionBirth].sort(),
    );
    expect(await stored(other)).toEqual(othersBefore);
    expect(await remainingFiles(Object.values(other.fileIds))).toHaveLength(11);

    const row = await fx.requestRow(id);
    expect(row).toMatchObject({ status: 'COMPLETED', pendingFileIds: [], failureCode: null });
    expect(row.report?.filesRemoved).toBe(6);
    expect(row.report?.items).toEqual([
      { key: 'PHOTO', erased: 4, kept: 0, reason: null },
      { key: 'AADHAAR_CARD_SCAN', erased: 2, kept: 0, reason: null },
      { key: 'OPTIONAL_IDENTITY_NUMBERS', erased: 3, kept: 0, reason: null },
      { key: 'MEDICAL_NOTES', erased: 1, kept: 0, reason: null },
      { key: 'BLOOD_GROUP_MOTHER_TONGUE', erased: 1, kept: 0, reason: null },
      ...(
        [
          'OTHER_DOCUMENTS',
          'ADDRESSES',
          'LEAVE_REASONS',
          'NOTIFICATIONS',
          'ENQUIRY_AND_APPLICATION',
          'GUARDIAN_DETAILS',
        ] as const
      ).map((key) => ({ key, erased: 0, kept: 0, reason: 'SETUP' })),
    ]);
  });

  it('should erase the recommended rows of a student who left, and keep the register and the logs', async () => {
    const made = await home('WITHDRAWN');
    const before = await stored(made);
    const id = await approved(made.child, made, RECOMMENDED_ERASURE_ROWS, 'WITHDRAWN');

    await run(id);

    const after = await stored(made);
    expect(after).toMatchObject({
      documents: ['BIRTH_CERTIFICATE', 'TC_INCOMING'],
      numbers: ['APAAR', 'CBSE_REGISTRATION'],
      addresses: 0,
      leave: { reason: ERASED_TEXT, status: 'APPROVED' },
      notice: {
        title: { en: ERASED_TEXT, hi: ERASED_TEXT },
        body: { en: ERASED_TEXT, hi: ERASED_TEXT },
        data: null,
        deletedAt: expect.any(Date),
      },
      // The delivery log is kept.
      deliveries: 1,
      application: { formData: {}, erasedAt: expect.any(Date), status: 'ENROLLED' },
      enquiry: {
        studentName: ERASED_TEXT,
        parentPhone: ERASED_PHONE,
        notes: null,
        status: 'ENROLLED',
      },
      guardian: {
        occupation: null,
        organization: null,
        designation: null,
        annualIncome: null,
        educationLevel: null,
      },
    });
    expect(after.student).toEqual({ ...before.student, medical: null });
    expect((await remainingFiles(Object.values(made.fileIds))).sort()).toEqual(
      [made.fileIds.birth, made.fileIds.incomingTc, made.fileIds.admissionBirth].sort(),
    );
    expect(storage.has('private', `erasure/${made.fileIds.photo}.pdf`)).toBe(false);
    expect(storage.has('private', `erasure/${made.fileIds.birth}.pdf`)).toBe(true);
  });

  it('should keep the rows that are not ticked, and say so', async () => {
    const made = await home('WITHDRAWN');
    const id = await approved(
      made.child,
      made,
      {
        ...RECOMMENDED_ERASURE_ROWS,
        PHOTO: { enrolled: false, left: false },
        ADDRESSES: { enrolled: false, left: false },
      },
      'WITHDRAWN',
    );
    const before = await stored(made);
    await run(id);
    const after = await stored(made);
    expect(after.profile.photo).toBe(before.profile.photo);
    expect(after.addresses).toBe(1);
    expect(after.documents).toEqual([
      'BIRTH_CERTIFICATE',
      'FAMILY_PHOTO',
      'PASSPORT_PHOTO',
      'TC_INCOMING',
    ]);
    expect(await remainingFiles([made.fileIds.photo, made.fileIds.passportPhoto])).toHaveLength(2);
    const item = await reportOf(id);
    expect(item('PHOTO')).toEqual({ key: 'PHOTO', erased: 0, kept: 0, reason: 'SETUP' });
    expect(item('ADDRESSES')?.reason).toBe('SETUP');
  });

  it('should erase by the list fixed at approval, whatever the setup says now', async () => {
    const made = await home();
    const id = await approved(made.child, made, {
      ...RECOMMENDED_ERASURE_ROWS,
      MEDICAL_NOTES: { enrolled: false, left: false },
    });
    // Ticked since, and unticked since.
    await fx.setPolicy(inst, {
      ...EVERYTHING,
      PHOTO: { enrolled: false, left: false },
    });
    await fx.asAdmin((tx) =>
      tx
        .update(studentProfiles)
        .set({ academicStatus: 'WITHDRAWN' })
        .where(eq(studentProfiles.id, made.child.id)),
    );
    await run(id);
    const after = await stored(made);
    expect(after.student.medical).not.toBeNull();
    expect(after.addresses).toBe(1);
    expect(after.profile.photo).toBeNull();
  });

  it('should change nothing on a second run, and complete once', async () => {
    const made = await home('WITHDRAWN');
    const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
    await run(id);
    const after = await stored(made);
    const row = await fx.requestRow(id);
    expect(await run(id)).toBeNull();
    await newRun().store(inst.tenantId, id);
    expect(await stored(made)).toEqual(after);
    expect(await fx.requestRow(id)).toEqual(row);
  });

  it('should add nothing when an activity runs again after its commit', async () => {
    const made = await home('WITHDRAWN');
    const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
    const activities = createDataErasureActivities(newRun());
    const input = { tenantId: inst.tenantId, requestId: id };
    await activities.beginErasure(input);
    for (const key of ERASURE_ROW_KEYS) await activities.eraseItem(input, key);
    const once = await fx.requestRow(id);
    for (const key of ERASURE_ROW_KEYS) await activities.eraseItem(input, key);
    const twice = await fx.requestRow(id);
    const sorted = (row: typeof once) =>
      [...(row.report?.items ?? [])].sort((x, y) => x.key.localeCompare(y.key));
    expect(sorted(twice)).toEqual(sorted(once));
    expect(twice.pendingFileIds.sort()).toEqual(once.pendingFileIds.sort());
    // A begun run goes on when its start is delivered again.
    expect(await activities.beginErasure(input)).not.toBeNull();
    await activities.purgeErasedFiles(input);
    await activities.purgeErasedFiles(input);
    await activities.storeErasureResult(input);
    await activities.storeErasureResult(input);
    expect((await fx.requestRow(id)).status).toBe('COMPLETED');
  });

  it('should erase this institute’s rows and leave another institute’s rows of the same person', async () => {
    const made = await home('WITHDRAWN');
    const { inst: second } = await setUp();
    const there = await fx.join(second, made.child.userId, second.roleId);
    const theirPhoto = await addFile('PROFILE_PHOTO', second.tenantId);
    await fx.asAdmin(async (tx) => {
      await tx
        .update(tenantUserProfiles)
        .set({ profileImageFileId: theirPhoto, bloodGroup: 'A+' })
        .where(eq(tenantUserProfiles.tenantId, second.tenantId));
      await tx.insert(userIdentifiers).values({
        tenantId: second.tenantId,
        userId: made.child.userId,
        type: 'PASSPORT',
        valuePlain: 'P1234567',
        ...BY,
      });
      await tx.insert(userAddresses).values({
        tenantId: second.tenantId,
        userId: made.child.userId,
        type: 'CURRENT',
        line1: SECRET,
        city: 'Pune',
        state: 'MH',
        postalCode: '411001',
        ...BY,
      });
    });
    const theirScan = await addDocument(made.child.userId, 'AADHAAR_CARD', null, second.tenantId);
    const records = async (tenantId: string) =>
      fx.asAdmin(async (tx) => ({
        documents: (
          await tx
            .select({ type: userDocuments.type })
            .from(userDocuments)
            .where(
              and(
                eq(userDocuments.tenantId, tenantId),
                eq(userDocuments.userId, made.child.userId),
              ),
            )
        ).map((row) => row.type),
        addresses: (
          await tx
            .select({ id: userAddresses.id })
            .from(userAddresses)
            .where(
              and(
                eq(userAddresses.tenantId, tenantId),
                eq(userAddresses.userId, made.child.userId),
              ),
            )
        ).length,
      }));
    const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');

    await run(id);

    const mine = await records(inst.tenantId);
    expect(mine.addresses).toBe(0);
    expect(mine.documents).not.toContain('AADHAAR_CARD');
    expect(mine.documents).not.toContain('PASSPORT_PHOTO');
    const item = await reportOf(id);
    expect(item('ADDRESSES')).toEqual({ key: 'ADDRESSES', erased: 1, kept: 0, reason: null });
    expect(item('AADHAAR_CARD_SCAN')).toMatchObject({ erased: 2, kept: 0, reason: null });
    expect(await records(second.tenantId)).toEqual({ documents: ['AADHAAR_CARD'], addresses: 1 });
    expect(await remainingFiles([theirScan])).toEqual([theirScan]);
    // This institute's own rows go; the other institute's stay.
    const theirs = await fx.asAdmin((tx) =>
      tx
        .select({
          photo: tenantUserProfiles.profileImageFileId,
          bloodGroup: tenantUserProfiles.bloodGroup,
        })
        .from(tenantUserProfiles)
        .where(eq(tenantUserProfiles.tenantId, second.tenantId)),
    );
    expect(theirs).toContainEqual({ photo: theirPhoto, bloodGroup: 'A+' });
    const numbers = await fx.asAdmin((tx) =>
      tx
        .select({ tenantId: userIdentifiers.tenantId, type: userIdentifiers.type })
        .from(userIdentifiers)
        .where(eq(userIdentifiers.userId, made.child.userId)),
    );
    expect(numbers).toContainEqual({ tenantId: second.tenantId, type: 'PASSPORT' });
    expect(
      numbers
        .filter((row) => row.tenantId === inst.tenantId)
        .map((row) => row.type)
        .sort(),
    ).toEqual(['APAAR', 'CBSE_REGISTRATION']);
    expect(await remainingFiles([theirPhoto])).toEqual([theirPhoto]);
    expect(await remainingFiles([made.fileIds.photo])).toEqual([]);

    // The other way round: the same steps in the other institute take its rows and no others.
    await addDocument(made.child.userId, 'AADHAAR_CARD');
    await fx.asAdmin(async (tx) => {
      await tx.insert(userAddresses).values({
        tenantId: inst.tenantId,
        userId: made.child.userId,
        type: 'PERMANENT',
        line1: SECRET,
        city: 'Pune',
        state: 'MH',
        postalCode: '411001',
        ...BY,
      });
    });
    const kept = await records(inst.tenantId);
    await fx.asAdmin(async (tx) => {
      const subject = {
        tenantId: second.tenantId,
        studentProfileId: randomUUID(),
        userId: made.child.userId,
        membershipId: there.membershipId,
        guardianProfileId: null,
        sharedHere: false,
      };
      for (const step of [ERASERS.ADDRESSES[0], ERASERS.AADHAAR_CARD_SCAN[0]]) {
        expect(await step.count(tx, subject)).toEqual({ erased: 1, kept: 0, reason: null });
        expect(await step.run(tx, subject)).toMatchObject({ erased: 1, kept: 0, reason: null });
      }
    });
    expect(await records(second.tenantId)).toEqual({ documents: [], addresses: 0 });
    expect(await records(inst.tenantId)).toEqual(kept);
    expect(kept).toMatchObject({ addresses: 1 });
    expect(kept.documents).toContain('AADHAAR_CARD');
  });

  it('should keep the photo, numbers and documents of a former student who works here now', async () => {
    const made = await home('GRADUATED');
    await fx.join(inst, made.child.userId, inst.roleId);
    const general = await notify(made.child, null);
    const before = await stored(made);
    const id = await approved(made.child, made, EVERYTHING, 'GRADUATED');
    await run(id);
    const after = await stored(made);
    expect(after.profile).toEqual(before.profile);
    expect(after.numbers).toEqual(before.numbers);
    expect(after.documents).toEqual(before.documents);
    expect(after.addresses).toBe(1);
    // What belongs to the studentship goes.
    expect(after.student.medical).toBeNull();
    expect(after.leave?.reason).toBe(ERASED_TEXT);
    expect(after.notice?.data).toBeNull();
    const [kept] = await fx.asAdmin((tx) =>
      tx
        .select({ data: notifications.data })
        .from(notifications)
        .where(eq(notifications.id, general)),
    );
    expect(kept?.data).toEqual({ name: SECRET });
    const item = await reportOf(id);
    expect(item('PHOTO')).toMatchObject({ kept: 3, reason: 'SHARED' });
    expect(item('ADDRESSES')).toEqual({ key: 'ADDRESSES', erased: 0, kept: 1, reason: 'SHARED' });
    expect(item('AADHAAR_CARD_SCAN')).toMatchObject({ erased: 1, kept: 1, reason: 'SHARED' });
    expect(item('OTHER_DOCUMENTS')).toEqual({
      key: 'OTHER_DOCUMENTS',
      erased: 0,
      kept: 1,
      reason: 'SHARED',
    });
    const { fileIds } = made;
    const scans = [fileIds.passportPhoto, fileIds.removedPhoto, fileIds.aadhaar, fileIds.income];
    expect((await remainingFiles(scans)).sort()).toEqual([...scans].sort());
  });

  it('should report the same in each institute of a person who studied in both', async () => {
    const addAddress = (userId: string) =>
      fx.asAdmin((tx) =>
        tx.insert(userAddresses).values({
          tenantId: inst.tenantId,
          userId,
          type: 'CURRENT',
          line1: SECRET,
          city: 'Pune',
          state: 'MH',
          postalCode: '411001',
          ...BY,
        }),
      );
    const studied = async (userId: string) => {
      const child = await fx.enrol(inst, userId, 'WITHDRAWN');
      const fileIds = [
        await addDocument(userId, 'AADHAAR_CARD'),
        await addDocument(userId, 'INCOME_CERTIFICATE'),
        await addDocument(userId, 'PASSPORT_PHOTO'),
      ];
      await addAddress(userId);
      return { inst, child, fileIds };
    };
    const both = await fx.person('Both');
    const firstOne = await studied(both);
    const firstOnly = await studied(await fx.person('First'));
    ({ inst, yearId, standardId, consentNoticeId } = await setUp());
    const secondOne = await studied(both);
    const secondOnly = await studied(await fx.person('Second'));

    const reports: string[] = [];
    for (const made of [firstOne, firstOnly, secondOne, secondOnly]) {
      const before = await fx.tally(made.inst, made.child, null);
      inst = made.inst;
      const id = await approved(made.child, made.inst, EVERYTHING, 'WITHDRAWN');
      await run(id);
      const { report } = await fx.requestRow(id);
      expect(report?.items).toEqual(before);
      expect(report).toMatchObject({ filesRemoved: 3, filesKept: 0 });
      const addresses = { key: 'ADDRESSES', erased: 1, kept: 0, reason: null };
      expect(report?.items).toContainEqual(addresses);
      expect(await remainingFiles(made.fileIds)).toEqual([]);
      reports.push(JSON.stringify(report));
      // The first run left the other institute's files.
      if (made === firstOne) expect(await remainingFiles(secondOne.fileIds)).toHaveLength(3);
    }
    expect(new Set(reports).size).toBe(1);
  });

  it('should keep a guardian’s details while another child studies here', async () => {
    const made = await home('WITHDRAWN');
    const sibling = await fx.student(inst, 'ENROLLED');
    await fx.link(inst, sibling.id, made.guardianProfileId);
    const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
    await run(id);
    expect((await stored(made)).guardian?.occupation).toBe('Engineer');
    expect((await reportOf(id))('GUARDIAN_DETAILS')).toEqual({
      key: 'GUARDIAN_DETAILS',
      erased: 0,
      kept: 1,
      reason: 'OTHER_CHILD',
    });
    await fx.asAdmin((tx) =>
      tx
        .update(studentProfiles)
        .set({ academicStatus: 'WITHDRAWN' })
        .where(eq(studentProfiles.id, sibling.id)),
    );
    const again = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
    await run(again);
    expect((await stored(made)).guardian?.occupation).toBeNull();
  });

  describe('whose guardian details go', () => {
    const occupations = async (...guardianIds: string[]) => {
      const found = await fx.asAdmin((tx) =>
        tx
          .select({ id: guardianProfiles.id, occupation: guardianProfiles.occupation })
          .from(guardianProfiles)
          .where(inArray(guardianProfiles.id, guardianIds)),
      );
      return guardianIds.map((id) => found.find((row) => row.id === id)?.occupation ?? null);
    };
    const only = Object.fromEntries(
      ERASURE_ROW_KEYS.map((key) => [key, { enrolled: false, left: key === 'GUARDIAN_DETAILS' }]),
    ) as ErasureRows;

    it('should erase those of the guardian who asked, and keep the other’s with the reason', async () => {
      const made = await home('WITHDRAWN');
      const other = await fx.guardian(inst, [made.child.id]);
      const id = await approved(made.child, made, only, 'WITHDRAWN');
      const before = await fx.tally(inst, made.child, made.guardianProfileId);
      await run(id);
      expect(await occupations(made.guardianProfileId, other.guardianProfileId)).toEqual([
        null,
        'Engineer',
      ]);
      const item = (await reportOf(id))('GUARDIAN_DETAILS');
      expect(item).toEqual({
        key: 'GUARDIAN_DETAILS',
        erased: 1,
        kept: 1,
        reason: 'OTHER_GUARDIAN',
      });
      expect(before.find(({ key }) => key === 'GUARDIAN_DETAILS')).toEqual(item);
    });

    it('should erase those of the guardian named on a written request, not of who recorded it', async () => {
      const made = await home('WITHDRAWN');
      // The recorder is a guardian of the student too, and did not ask as one.
      const recorder = await fx.guardian(inst, [made.child.id]);
      const id = await approved(made.child, recorder, only, 'WITHDRAWN', {
        channel: 'WRITTEN',
        guardianProfileId: made.guardianProfileId,
      });
      await run(id);
      expect(await occupations(made.guardianProfileId, recorder.guardianProfileId)).toEqual([
        null,
        'Engineer',
      ]);
    });

    it('should erase nobody’s when a written request names no guardian', async () => {
      const made = await home('WITHDRAWN');
      const id = await approved(made.child, made, only, 'WITHDRAWN', { channel: 'WRITTEN' });
      await run(id);
      expect(await occupations(made.guardianProfileId)).toEqual(['Engineer']);
      expect((await reportOf(id))('GUARDIAN_DETAILS')).toMatchObject({
        erased: 0,
        kept: 1,
        reason: 'OTHER_GUARDIAN',
      });
      const before = await fx.tally(inst, made.child, null);
      expect(before.find(({ key }) => key === 'GUARDIAN_DETAILS')).toMatchObject({
        erased: 0,
        kept: 1,
        reason: 'OTHER_GUARDIAN',
      });
    });

    it('should keep those of a named guardian who was never linked to the student', async () => {
      const made = await home('WITHDRAWN');
      const stranger = await fx.guardian(inst, []);
      const id = await approved(made.child, made, only, 'WITHDRAWN', {
        channel: 'WRITTEN',
        guardianProfileId: stranger.guardianProfileId,
      });
      await run(id);
      expect(await occupations(made.guardianProfileId, stranger.guardianProfileId)).toEqual([
        'Engineer',
        'Engineer',
      ]);
    });

    it('should erase those of a guardian whose profile was deleted after asking', async () => {
      const made = await home('WITHDRAWN');
      await fx.asAdmin((tx) =>
        tx
          .update(guardianProfiles)
          .set({ deletedAt: new Date(), deletedBy: inst.userId })
          .where(eq(guardianProfiles.id, made.guardianProfileId)),
      );
      const id = await approved(made.child, made, only, 'WITHDRAWN');
      await run(id);
      expect(await occupations(made.guardianProfileId)).toEqual([null]);
      expect((await reportOf(id))('GUARDIAN_DETAILS')).toMatchObject({ erased: 1, kept: 0 });
    });

    it('should erase nobody’s when a portal request came from a member who is no guardian', async () => {
      const made = await home('WITHDRAWN');
      const member = await fx.member(inst, 'principal');
      const id = await approved(made.child, member, only, 'WITHDRAWN');
      await run(id);
      expect(await occupations(made.guardianProfileId)).toEqual(['Engineer']);
      expect((await reportOf(id))('GUARDIAN_DETAILS')).toMatchObject({
        erased: 0,
        kept: 1,
        reason: 'OTHER_GUARDIAN',
      });
    });

    it('should count once, and leave the others alone, when a run that failed runs again', async () => {
      const made = await home('WITHDRAWN');
      const other = await fx.guardian(inst, [made.child.id]);
      const id = await approved(made.child, made, only, 'WITHDRAWN');
      const activities = createDataErasureActivities(newRun());
      const input = { tenantId: inst.tenantId, requestId: id };
      await activities.beginErasure(input);
      await activities.eraseItem(input, 'GUARDIAN_DETAILS');
      await activities.failErasure(input, 'ERASE_FAILED');
      expect((await fx.requestRow(id)).status).toBe('FAILED');
      await run(id);
      expect((await fx.requestRow(id)).status).toBe('COMPLETED');
      expect(await occupations(made.guardianProfileId, other.guardianProfileId)).toEqual([
        null,
        'Engineer',
      ]);
      expect((await reportOf(id))('GUARDIAN_DETAILS')).toEqual({
        key: 'GUARDIAN_DETAILS',
        erased: 1,
        kept: 1,
        reason: 'OTHER_GUARDIAN',
      });
    });

    it('should keep those of the guardian who asked for the other child, and the other’s', async () => {
      const made = await home('WITHDRAWN');
      const other = await fx.guardian(inst, [made.child.id]);
      const sibling = await fx.student(inst, 'ENROLLED');
      await fx.link(inst, sibling.id, made.guardianProfileId);
      const id = await approved(made.child, made, only, 'WITHDRAWN');
      await run(id);
      expect(await occupations(made.guardianProfileId, other.guardianProfileId)).toEqual([
        'Engineer',
        'Engineer',
      ]);
      expect((await reportOf(id))('GUARDIAN_DETAILS')).toEqual({
        key: 'GUARDIAN_DETAILS',
        erased: 0,
        kept: 2,
        reason: 'OTHER_CHILD',
      });
    });
  });

  describe('who reads what of a report', () => {
    const READ = /* GraphQL */ `
      query Read($id: ID!) {
        dataErasureRequest(id: $id) {
          status
          failureCode
          report { filesRemoved filesKept items { key erased kept reason } }
        }
      }`;
    const LIST = /* GraphQL */ `
      query List($student: ID!) {
        dataErasureRequests(filter: { studentProfileId: $student }) {
          edges { node { report { filesRemoved filesKept items { key erased kept reason } } } }
        }
      }`;
    interface Read {
      dataErasureRequest: {
        report: {
          filesRemoved: number | null;
          filesKept: number | null;
          items: {
            key: ErasureRowKey;
            erased: number | null;
            kept: number | null;
            reason: string | null;
          }[];
        };
      };
    }
    async function read(token: string, id: string) {
      const res = await gqlRequest<Read>(result.httpServer, {
        query: READ,
        variables: { id },
        token,
      });
      if (!res.data) throw new Error(JSON.stringify(res.errors));
      return res.data.dataErasureRequest;
    }

    async function two(finish: (id: string) => Promise<unknown>) {
      const plain = await home('WITHDRAWN');
      const elsewhere = await home('WITHDRAWN');
      const { inst: second } = await setUp();
      await fx.join(second, elsewhere.child.userId, second.roleId);
      await addDocument(elsewhere.child.userId, 'AADHAAR_CARD', null, second.tenantId);
      await fx.asAdmin((tx) =>
        tx.insert(userAddresses).values({
          tenantId: second.tenantId,
          userId: elsewhere.child.userId,
          type: 'CURRENT',
          line1: SECRET,
          city: 'Pune',
          state: 'MH',
          postalCode: '411001',
          ...BY,
        }),
      );
      const ids: string[] = [];
      for (const made of [plain, elsewhere]) {
        const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
        await finish(id);
        ids.push(id);
      }
      return { plain, elsewhere, plainId: ids[0], elsewhereId: ids[1] };
    }

    it('should tell everyone the same of a person with and without another institute', async () => {
      const made = await two((id) => run(id));
      const clerk = await fx.member(inst, 'admin_clerk');
      const limited = await fx.join(
        inst,
        await fx.person('Limited'),
        await fx.role(inst, [
          {
            action: 'manage',
            subject: 'DataErasureRequest',
            conditions: {
              studentProfileId: { $in: [made.plain.child.id, made.elsewhere.child.id] },
            },
          },
        ]),
      );
      const admin = { userId: inst.userId, membershipId: inst.membershipId, roleId: inst.roleId };
      const viewing = await fx.impersonate(inst, admin);
      for (const [one, other] of [
        [made.plain.token, made.elsewhere.token],
        [clerk.token, clerk.token],
        [limited.token, limited.token],
        [viewing, viewing],
        [fx.tokenOf(inst), fx.tokenOf(inst)],
      ]) {
        const without = await read(one, made.plainId);
        expect(JSON.stringify(await read(other, made.elsewhereId))).toBe(JSON.stringify(without));
        const list = (token: string, student: string) =>
          gqlRequest(result.httpServer, { query: LIST, variables: { student }, token });
        expect(JSON.stringify((await list(other, made.elsewhere.child.id)).data)).toBe(
          JSON.stringify((await list(one, made.plain.child.id)).data),
        );
        const item = (key: ErasureRowKey) => without.report.items.find((row) => row.key === key);
        for (const [key, erased] of [
          ['PHOTO', 4],
          ['AADHAAR_CARD_SCAN', 2],
          ['OTHER_DOCUMENTS', 1],
          ['ADDRESSES', 1],
          ['MEDICAL_NOTES', 1],
        ] as const) {
          expect(item(key)).toEqual({ key, erased, kept: 0, reason: null });
        }
      }
    });

    /** A former student who works here, and whose account uses the institute's photo. */
    async function sharing() {
      const made = await home('WITHDRAWN');
      await fx.join(inst, made.child.userId, inst.roleId);
      const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
      // Kept by the account, not by the role here.
      const account = await home('WITHDRAWN');
      await fx.asAdmin((tx) =>
        tx
          .update(userProfiles)
          .set({ profileImageFileId: account.fileIds.photo })
          .where(eq(userProfiles.userId, account.child.userId)),
      );
      const accountId = await approved(account.child, account, EVERYTHING, 'WITHDRAWN');
      await run(id);
      await run(accountId);
      return { made, id, account, accountId };
    }

    it('should count the same for everyone, and name what is shared to whoever may approve', async () => {
      const { made, id, account, accountId } = await sharing();
      const principal = await fx.member(inst, 'principal');
      const clerk = await fx.member(inst, 'admin_clerk');
      const viewing = await fx.impersonate(inst, inst);
      const limited = await fx.join(
        inst,
        await fx.person('Limited'),
        await fx.role(inst, [
          {
            action: 'manage',
            subject: 'DataErasureRequest',
            conditions: { studentProfileId: { $in: [made.child.id, account.child.id] } },
          },
        ]),
      );
      const { report: whole } = await read(principal.token, id);
      expect((await read(fx.tokenOf(inst), id)).report).toEqual(whole);
      const shared = whole.items.filter((item) => item.reason === 'SHARED').map(({ key }) => key);
      expect(shared).toEqual([
        'PHOTO',
        'AADHAAR_CARD_SCAN',
        'OPTIONAL_IDENTITY_NUMBERS',
        'BLOOD_GROUP_MOTHER_TONGUE',
        'OTHER_DOCUMENTS',
        'ADDRESSES',
      ]);
      expect((await read(principal.token, accountId)).report).toMatchObject({
        filesRemoved: 7,
        filesKept: 1,
      });
      for (const [reader, own, accounts] of [
        ['guardian', made.token, account.token],
        ['clerk', clerk.token, clerk.token],
        ['limited', limited.token, limited.token],
        ['impersonator', viewing, viewing],
      ]) {
        expect((await read(own, id)).report, reader).toEqual({
          filesRemoved: null,
          filesKept: null,
          items: whole.items.map((item) =>
            item.key === 'GUARDIAN_DETAILS'
              ? { key: item.key, erased: null, kept: null, reason: null }
              : { ...item, reason: null },
          ),
        });
        expect((await read(accounts, accountId)).report, reader).toMatchObject({
          filesRemoved: null,
          filesKept: null,
        });
      }
    });

    it('should tell a clerk the same of a run that stopped', async () => {
      const made = await two(async (id) => {
        const activities = createDataErasureActivities(newRun());
        const input = { tenantId: inst.tenantId, requestId: id };
        await activities.beginErasure(input);
        for (const key of ['PHOTO', 'ADDRESSES'] as const) await activities.eraseItem(input, key);
        await activities.failErasure(input, 'ERASE_FAILED');
      });
      const clerk = await fx.member(inst, 'admin_clerk');
      expect(JSON.stringify(await read(clerk.token, made.elsewhereId))).toBe(
        JSON.stringify(await read(clerk.token, made.plainId)),
      );
    });

    it('should tell nobody of the guardians’ other children and details, whoever asked', async () => {
      const clerk = await fx.member(inst, 'admin_clerk');
      const seen: string[] = [];
      for (const arrange of [
        'an asker with no other child, and no details of the other guardian',
        'an asker with another child',
        'details of the other guardian',
        'both',
      ]) {
        const made = await home('WITHDRAWN');
        const other = await fx.guardian(inst, [made.child.id]);
        if (arrange.startsWith('an asker with no') || arrange.startsWith('an asker with another')) {
          await fx.asAdmin((tx) =>
            tx
              .update(guardianProfiles)
              .set({
                occupation: null,
                organization: null,
                designation: null,
                annualIncome: null,
                educationLevel: null,
              })
              .where(eq(guardianProfiles.id, other.guardianProfileId)),
          );
        }
        if (arrange.startsWith('an asker with another') || arrange === 'both') {
          const sibling = await fx.student(inst, 'ENROLLED');
          await fx.link(inst, sibling.id, made.guardianProfileId);
        }
        const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
        await run(id);
        const entry = audit.mock.calls
          .map(([call]) => call)
          .find((call) => call.metadata?.requestId === id);
        const reports = [JSON.stringify(entry?.metadata?.report)];
        for (const token of [made.token, other.token, clerk.token]) {
          const { report } = await read(token, id);
          expect(report.items.find((row) => row.key === 'GUARDIAN_DETAILS')).toEqual({
            key: 'GUARDIAN_DETAILS',
            erased: null,
            kept: null,
            reason: null,
          });
          reports.push(JSON.stringify(report));
        }
        seen.push(JSON.stringify(reports));
      }
      expect(new Set(seen).size).toBe(1);
    });

    it('should name an unticked row as kept by the setup to everyone', async () => {
      const made = await home('WITHDRAWN');
      const id = await approved(
        made.child,
        made,
        { ...EVERYTHING, GUARDIAN_DETAILS: { enrolled: false, left: false } },
        'WITHDRAWN',
      );
      await run(id);
      const { report } = await read(made.token, id);
      expect(report.items.find((row) => row.key === 'GUARDIAN_DETAILS')).toEqual({
        key: 'GUARDIAN_DETAILS',
        erased: null,
        kept: null,
        reason: 'SETUP',
      });
    });

    it('should write the same to the audit log, which more people read', async () => {
      const made = await two((id) => run(id));
      const [without, shared] = [made.plainId, made.elsewhereId].map((id) => {
        const entry = audit.mock.calls
          .map(([call]) => call)
          .find((c) => c.metadata?.requestId === id);
        return JSON.stringify(entry?.metadata?.report);
      });
      expect(without).toContain('MEDICAL_NOTES');
      expect(shared).toBe(without);
      expect(shared).not.toContain('SHARED');
    });
  });

  it('should keep an enquiry another application of it still needs', async () => {
    const made = await home('WITHDRAWN');
    const otherApplication = await addApplication({
      enquiryId: made.enquiryId,
      status: 'SUBMITTED',
    });
    const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
    await run(id);
    expect((await stored(made)).enquiry?.studentName).toBe(SECRET);
    expect((await reportOf(id))('ENQUIRY_AND_APPLICATION')).toMatchObject({
      kept: 1,
      reason: 'SHARED',
    });
    const [other] = await fx.asAdmin((tx) =>
      tx
        .select({ formData: admissionApplications.formData })
        .from(admissionApplications)
        .where(eq(admissionApplications.id, otherApplication)),
    );
    expect(other.formData).toEqual({ studentName: SECRET });
  });

  it('should keep and report a file a record still uses, and complete', async () => {
    const made = await home();
    const id = await approved(made.child, made);
    // The person's own account uses the same picture.
    await fx.asAdmin((tx) =>
      tx
        .update(userProfiles)
        .set({ profileImageFileId: made.fileIds.photo })
        .where(eq(userProfiles.userId, made.child.userId)),
    );
    await run(id);
    expect(await remainingFiles([made.fileIds.photo])).toHaveLength(1);
    expect(storage.has('private', `erasure/${made.fileIds.photo}.pdf`)).toBe(true);
    const row = await fx.requestRow(id);
    expect(row).toMatchObject({ status: 'COMPLETED', failureCode: null, pendingFileIds: [] });
    expect(row.report).toMatchObject({ filesRemoved: 5, filesKept: 1 });
    expect((await stored(made)).profile.photo).toBeNull();
  });

  it('should go on with the next file when one cannot be removed', async () => {
    const made = await home();
    const id = await approved(made.child, made);
    const remove = vi.spyOn(storage, 'delete').mockRejectedValueOnce(new Error(`${SECRET} denied`));
    await expect(run(id)).rejects.toMatchObject({ type: 'FILE_NOT_REMOVED', nonRetryable: false });
    remove.mockRestore();
    expect((await fx.requestRow(id)).pendingFileIds).toHaveLength(1);
    const activities = createDataErasureActivities(newRun());
    const input = { tenantId: inst.tenantId, requestId: id };
    await activities.purgeErasedFiles(input);
    await activities.storeErasureResult(input);
    expect((await fx.requestRow(id)).status).toBe('COMPLETED');
  });

  it('should not complete while a file is left', async () => {
    const made = await home();
    const id = await approved(made.child, made);
    const activities = createDataErasureActivities(newRun());
    const input = { tenantId: inst.tenantId, requestId: id };
    await activities.beginErasure(input);
    await activities.eraseItem(input, 'PHOTO');
    await expect(activities.storeErasureResult(input)).rejects.toThrow('The result was not stored');
    expect((await fx.requestRow(id)).status).toBe('IN_PROGRESS');
    expect(audit).not.toHaveBeenCalled();
  });

  it('should undo a row that failed half way and tell no value of it', async () => {
    const made = await home();
    const id = await approved(made.child, made);
    const activities = createDataErasureActivities(newRun());
    const input = { tenantId: inst.tenantId, requestId: id };
    await activities.beginErasure(input);
    const [step] = ERASERS.MEDICAL_NOTES;
    const original = step.run.bind(step);
    const failing = vi.spyOn(step, 'run').mockImplementationOnce(async (tx, subject) => {
      await original(tx, subject);
      throw new Error(`insert failed for ${SECRET}`);
    });
    const failure = await activities.eraseItem(input, 'MEDICAL_NOTES').catch((err: Error) => err);
    failing.mockRestore();
    expect(failure).toBeInstanceOf(Error);
    expect(JSON.stringify(failure, Object.getOwnPropertyNames(failure ?? {}))).not.toContain(
      SECRET,
    );
    expect((failure as Error).cause).toBeUndefined();
    expect((await stored(made)).student.medical).not.toBeNull();
    expect((await fx.requestRow(id)).report).toBeNull();
  });

  it('should refuse a row that was not fixed, a run that was not begun and another institute', async () => {
    const made = await home();
    const { inst: second } = await setUp();
    const id = await approved(made.child, made);
    const before = await stored(made);
    const repo = new ErasureRepository(result.db);
    await expect(repo.erase(inst.tenantId, id, 'PHOTO', () => {})).rejects.toThrow(
      'not part of this run',
    );
    expect(await repo.begin(second.tenantId, id)).toBeNull();
    await repo.begin(inst.tenantId, id);
    for (const [tenantId, key] of [
      [inst.tenantId, 'ADDRESSES'],
      [second.tenantId, 'PHOTO'],
      [second.tenantId, 'ADDRESSES'],
    ] as const) {
      await expect(repo.erase(tenantId, id, key, () => {})).rejects.toThrow('not part of this run');
    }
    expect(await repo.pendingFiles(second.tenantId, id)).toEqual([]);
    await repo.complete(second.tenantId, id);
    expect((await fx.requestRow(id)).status).toBe('IN_PROGRESS');
    expect(await repo.result(second.tenantId, id)).toBeNull();
    expect(await repo.fail(second.tenantId, id, 'ERASE_FAILED')).toBeNull();
    expect(await stored(made)).toEqual(before);
  });

  it('should erase nothing while execution is off, and leave the request approved', async () => {
    const made = await home();
    const id = await approved(made.child, made);
    const before = await stored(made);
    enabled = false;
    expect(await run(id)).toBeNull();
    expect((await fx.requestRow(id)).status).toBe('APPROVED');
    expect(await stored(made)).toEqual(before);
    enabled = true;
    await run(id);
    expect((await fx.requestRow(id)).status).toBe('COMPLETED');
  });

  it.each([
    'PENDING',
    'REJECTED',
    'WITHDRAWN',
  ] as const)('should not run a request that is %s', async (status) => {
    const made = await home();
    const id = await fx.asAdmin(async (tx) => {
      const [row] = await tx
        .insert(dataErasureRequests)
        .values({
          tenantId: inst.tenantId,
          studentProfileId: made.child.id,
          requestedByMembershipId: made.membershipId,
          channel: 'PORTAL',
          dueAt: new Date(Date.now() + 86_400_000),
          ...BY,
        })
        .returning({ id: dataErasureRequests.id });
      if (status !== 'PENDING') {
        await tx
          .update(dataErasureRequests)
          .set(
            status === 'REJECTED'
              ? {
                  status,
                  rejectionReason: 'Not now, the student studies here.',
                  decidedAt: new Date(),
                  decidedByMembershipId: inst.membershipId,
                }
              : { status },
          )
          .where(eq(dataErasureRequests.id, row.id));
      }
      return row.id;
    });
    expect(await run(id)).toBeNull();
    expect((await fx.requestRow(id)).status).toBe(status);
  });

  it('should tell the audit log and the event ids and counts only', async () => {
    const made = await home('WITHDRAWN');
    const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
    await run(id);
    expect(emit.mock.calls).toEqual([
      [
        'DATA_ERASURE.completed',
        { tenantId: inst.tenantId, requestId: id, studentProfileId: made.child.id },
      ],
    ]);
    expect(audit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        tenantId: inst.tenantId,
        action: 'completeDataErasure',
        actionType: 'DELETE',
        entityType: 'Student',
        entityId: made.child.id,
        changes: null,
      }),
    );
    expect(JSON.stringify([audit.mock.calls, await fx.requestRow(id)])).not.toContain(SECRET);
  });

  it('should leave consent records as they are', async () => {
    const made = await home('WITHDRAWN');
    const counts = () =>
      fx.asAdmin((tx) =>
        tx
          .select({
            id: consentRecords.id,
            isGranted: consentRecords.isGranted,
            purpose: consentRecords.purpose,
          })
          .from(consentRecords)
          .where(eq(consentRecords.studentProfileId, made.child.id)),
      );
    const before = await counts();
    expect(before).toHaveLength(1);
    const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
    await run(id);
    expect(await counts()).toEqual(before);
  });

  describe('documents of the admission', () => {
    it('should keep the only copy of a kept type, its file too, and erase the rest by their rows', async () => {
      const made = await home('WITHDRAWN');
      const kept = made.fileIds.admissionBirth;
      const incomingTc = await addAdmissionDocument(made.applicationId, 'TC_INCOMING');
      const income = await addAdmissionDocument(made.applicationId, 'INCOME_CERTIFICATE');
      const unknown = await addAdmissionDocument(made.applicationId, 'SPORTS_CERTIFICATE');
      const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
      await run(id);
      const left = await fx.asAdmin((tx) =>
        tx
          .select({ type: applicationDocuments.type })
          .from(applicationDocuments)
          .where(eq(applicationDocuments.applicationId, made.applicationId)),
      );
      expect(left.map((row) => row.type).sort()).toEqual(['BIRTH_CERTIFICATE', 'TC_INCOMING']);
      expect((await remainingFiles([kept, incomingTc, income, unknown])).sort()).toEqual(
        [kept, incomingTc].sort(),
      );
      for (const fileId of [kept, incomingTc]) {
        expect(storage.has('private', `erasure/${fileId}.pdf`)).toBe(true);
      }
      expect((await reportOf(id))('OTHER_DOCUMENTS')).toMatchObject({ erased: 3, kept: 0 });
      expect((await reportOf(id))('ENQUIRY_AND_APPLICATION')).toMatchObject({ erased: 2 });
    });

    it('should keep them all when only the enquiry and the application are ticked', async () => {
      const made = await home('WITHDRAWN');
      const income = await addAdmissionDocument(made.applicationId, 'INCOME_CERTIFICATE');
      const only = Object.fromEntries(
        ERASURE_ROW_KEYS.map((key) => [
          key,
          { enrolled: false, left: key === 'ENQUIRY_AND_APPLICATION' },
        ]),
      ) as ErasureRows;
      const id = await approved(made.child, made, only, 'WITHDRAWN');
      await run(id);
      expect((await stored(made)).application?.formData).toEqual({});
      const f = made.fileIds;
      const all = [income, f.admissionPhoto, f.admissionAadhaar, f.admissionBirth];
      expect(await remainingFiles(all)).toHaveLength(4);
    });
  });

  describe('switched off while a run is going', () => {
    it('should stop between two items, end as failed and run again later', async () => {
      const made = await home();
      const id = await approved(made.child, made);
      const activities = createDataErasureActivities(newRun());
      const input = { tenantId: inst.tenantId, requestId: id };
      await activities.beginErasure(input);
      await activities.eraseItem(input, 'PHOTO');
      enabled = false;
      await expect(activities.eraseItem(input, 'MEDICAL_NOTES')).rejects.toMatchObject({
        type: 'EXECUTION_OFF',
        nonRetryable: true,
      });
      expect((await stored(made)).student.medical).not.toBeNull();
      await activities.failErasure(input, 'EXECUTION_OFF');
      expect(await fx.requestRow(id)).toMatchObject({
        status: 'FAILED',
        failureCode: 'EXECUTION_OFF',
      });
      enabled = true;
      await run(id);
      expect(await fx.requestRow(id)).toMatchObject({ status: 'COMPLETED', failureCode: null });
      expect((await stored(made)).student.medical).toBeNull();
    });

    it('should stop between two steps of one item', async () => {
      const made = await home();
      const id = await approved(made.child, made);
      const activities = createDataErasureActivities(newRun());
      const input = { tenantId: inst.tenantId, requestId: id };
      await activities.beginErasure(input);
      const [step] = ERASERS.PHOTO;
      const original = step.run.bind(step);
      const turning = vi.spyOn(step, 'run').mockImplementationOnce(async (tx, subject) => {
        const done = await original(tx, subject);
        enabled = false;
        return done;
      });
      await expect(activities.eraseItem(input, 'PHOTO')).rejects.toMatchObject({
        type: 'EXECUTION_OFF',
      });
      turning.mockRestore();
      const after = await stored(made);
      expect(after.profile.photo).toBeNull();
      expect(after.documents).toContain('PASSPORT_PHOTO');
    });

    it('should remove no file before the purge, nor the next one within it', async () => {
      const made = await home();
      const id = await approved(made.child, made);
      const activities = createDataErasureActivities(newRun());
      const input = { tenantId: inst.tenantId, requestId: id };
      await activities.beginErasure(input);
      await activities.eraseItem(input, 'PHOTO');
      const pending = (await fx.requestRow(id)).pendingFileIds;
      enabled = false;
      const off = { type: 'EXECUTION_OFF', nonRetryable: true };
      await expect(activities.purgeErasedFiles(input)).rejects.toMatchObject(off);
      expect(await remainingFiles(pending)).toHaveLength(pending.length);
      enabled = true;
      const remove = storage.delete.bind(storage);
      const turning = vi.spyOn(storage, 'delete').mockImplementationOnce(async (...args) => {
        enabled = false;
        return remove(...args);
      });
      await expect(activities.purgeErasedFiles(input)).rejects.toMatchObject(off);
      turning.mockRestore();
      expect(await remainingFiles(pending)).toHaveLength(pending.length - 1);
      expect((await fx.requestRow(id)).pendingFileIds).toHaveLength(pending.length - 1);
    });

    it('should end a begun run whose start is delivered again, and leave an approved one', async () => {
      const made = await home();
      const id = await approved(made.child, made);
      const activities = createDataErasureActivities(newRun());
      const input = { tenantId: inst.tenantId, requestId: id };
      enabled = false;
      expect(await activities.beginErasure(input)).toBeNull();
      expect((await fx.requestRow(id)).status).toBe('APPROVED');
      enabled = true;
      await activities.beginErasure(input);
      enabled = false;
      expect(await activities.beginErasure(input)).toBeNull();
      expect(await fx.requestRow(id)).toMatchObject({
        status: 'FAILED',
        failureCode: 'EXECUTION_OFF',
      });
      expect(emit).toHaveBeenCalledWith('DATA_ERASURE.failed', {
        tenantId: inst.tenantId,
        requestId: id,
        studentProfileId: made.child.id,
      });
    });
  });

  describe('a membership given while the run decides', () => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 300));

    it('should wait for another role here, and keep what it shares', async () => {
      const made = await home('WITHDRAWN');
      const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
      const activities = createDataErasureActivities(newRun());
      const input = { tenantId: inst.tenantId, requestId: id };
      await activities.beginErasure(input);
      let erasing: Promise<unknown> | undefined;
      await fx.asAdmin(async (tx) => {
        await insertOrRestoreMembership(tx, {
          userId: made.child.userId,
          tenantId: inst.tenantId,
          roleId: inst.roleId,
          abilities: [],
          actorId: inst.userId,
        });
        erasing = activities.eraseItem(input, 'ADDRESSES');
        await wait();
      });
      await erasing;
      expect((await stored(made)).addresses).toBe(1);
      expect((await reportOf(id))('ADDRESSES')).toMatchObject({ erased: 0, kept: 1 });
    });

    it('should wait for a membership brought back, for its documents too', async () => {
      const made = await home('WITHDRAWN');
      const there = await fx.join(inst, made.child.userId, inst.roleId);
      await fx.asAdmin((tx) =>
        tx
          .update(memberships)
          .set({ deletedAt: new Date(), deletedBy: inst.userId })
          .where(eq(memberships.id, there.membershipId)),
      );
      const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
      const activities = createDataErasureActivities(newRun());
      const input = { tenantId: inst.tenantId, requestId: id };
      await activities.beginErasure(input);
      let erasing: Promise<unknown> | undefined;
      await fx.asAdmin(async (tx) => {
        await restoreMembership(tx, { membershipId: there.membershipId, actorId: inst.userId });
        erasing = activities.eraseItem(input, 'OTHER_DOCUMENTS');
        await wait();
      });
      await erasing;
      expect((await stored(made)).documents).toContain('INCOME_CERTIFICATE');
    });

    it('should make a membership wait until the step has committed', async () => {
      const made = await home('WITHDRAWN');
      const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
      const activities = createDataErasureActivities(newRun());
      const input = { tenantId: inst.tenantId, requestId: id };
      await activities.beginErasure(input);
      const [step] = ERASERS.ADDRESSES;
      const original = step.run.bind(step);
      let joined = false;
      let joining: Promise<unknown> | undefined;
      const slow = vi.spyOn(step, 'run').mockImplementationOnce(async (tx, subject) => {
        joining = fx
          .asAdmin((other) =>
            insertOrRestoreMembership(other, {
              userId: made.child.userId,
              tenantId: inst.tenantId,
              roleId: inst.roleId,
              abilities: [],
              actorId: inst.userId,
            }),
          )
          .then(() => {
            joined = true;
          });
        await wait();
        expect(joined).toBe(false);
        return original(tx, subject);
      });
      await activities.eraseItem(input, 'ADDRESSES');
      slow.mockRestore();
      await joining;
      expect(joined).toBe(true);
      expect((await stored(made)).addresses).toBe(0);
    });
  });

  it('should erase the details of a guardian whose link was removed', async () => {
    const made = await home('WITHDRAWN');
    await fx.asAdmin((tx) =>
      tx
        .update(studentGuardianLinks)
        .set({ deletedAt: new Date(), deletedBy: inst.userId })
        .where(eq(studentGuardianLinks.studentProfileId, made.child.id)),
    );
    const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
    await run(id);
    expect((await stored(made)).guardian?.occupation).toBeNull();
    expect((await reportOf(id))('GUARDIAN_DETAILS')).toMatchObject({ erased: 1, kept: 0 });
  });

  it('should not keep a guardian’s details for a child they are no longer linked to', async () => {
    const made = await home('WITHDRAWN');
    const sibling = await fx.student(inst, 'ENROLLED');
    await fx.link(inst, sibling.id, made.guardianProfileId);
    await fx.asAdmin((tx) =>
      tx
        .update(studentGuardianLinks)
        .set({ deletedAt: new Date(), deletedBy: inst.userId })
        .where(eq(studentGuardianLinks.studentProfileId, sibling.id)),
    );
    const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
    await run(id);
    expect((await stored(made)).guardian?.occupation).toBeNull();
  });

  it('should announce after the result is stored, and again when a store was away', async () => {
    const made = await home();
    const id = await approved(made.child, made);
    const activities = createDataErasureActivities(newRun());
    const input = { tenantId: inst.tenantId, requestId: id };
    const info = await activities.beginErasure(input);
    for (const key of info?.items ?? []) await activities.eraseItem(input, key);
    await activities.purgeErasedFiles(input);
    await expect(activities.announceErasure(input)).rejects.toThrow('not announced');
    expect(audit).not.toHaveBeenCalled();
    await activities.storeErasureResult(input);
    audit.mockRejectedValueOnce(new Error(`${SECRET} away`));
    await expect(activities.announceErasure(input)).rejects.toMatchObject({ nonRetryable: false });
    expect((await fx.requestRow(id)).status).toBe('COMPLETED');
    await activities.announceErasure(input);
    expect(audit).toHaveBeenCalledTimes(2);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  describe('the preview', () => {
    it.each([
      ['a family with data in every row', async () => undefined],
      [
        'a person with a membership elsewhere',
        async (made: Home) => {
          const { inst: second } = await setUp();
          await fx.join(second, made.child.userId, second.roleId);
        },
      ],
      [
        'a former student who works here',
        async (made: Home) => {
          await fx.join(inst, made.child.userId, inst.roleId);
          await notify(made.child, null);
        },
      ],
      [
        'a guardian with another child, and one without',
        async (made: Home) => {
          const sibling = await fx.student(inst, 'ENROLLED');
          await fx.link(inst, sibling.id, made.guardianProfileId);
          await fx.guardian(inst, [made.child.id]);
        },
      ],
      [
        'an enquiry another application needs',
        async (made: Home) => {
          await addApplication({ enquiryId: made.enquiryId, status: 'SUBMITTED' });
        },
      ],
    ] as const)('should name what the report names, and nothing after the erasure: %s', async (_label, arrange) => {
      const made = await home('WITHDRAWN');
      await arrange(made);
      const before = await fx.tally(inst, made.child, made.guardianProfileId);
      expect(before.filter((item) => item.erased + item.kept === 0)).toEqual([]);
      const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
      await run(id);
      expect((await fx.requestRow(id)).report?.items).toEqual(before);
      expect(await fx.tally(inst, made.child, made.guardianProfileId)).toEqual(
        before.map((item) => ({ ...item, erased: 0 })),
      );
    });
  });
});
