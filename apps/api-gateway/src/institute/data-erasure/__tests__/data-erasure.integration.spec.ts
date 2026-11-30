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
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { count, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../../app/app.module';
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
  ) => {
    const fileId = await addFile('USER_DOCUMENT', null, userId);
    await fx.asAdmin(async (tx) => {
      const [document] = await tx
        .insert(userDocuments)
        .values({ userId, type, description: SECRET, deletedAt, ...BY })
        .returning({ id: userDocuments.id });
      await tx
        .insert(userDocumentFiles)
        .values({ userId, documentId: document.id, fileId, position: 0, deletedAt, ...BY });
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
    await activities.completeErasure(input);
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
      [made.fileIds.birth, made.fileIds.incomingTc].sort(),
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
    await newRun().complete(inst.tenantId, id);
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
    await activities.completeErasure(input);
    await activities.completeErasure(input);
    expect((await fx.requestRow(id)).status).toBe('COMPLETED');
  });

  it('should leave a person’s shared records alone while another institute holds a membership', async () => {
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
    });
    const id = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');

    await run(id);

    const documentsLeft = await fx.asAdmin((tx) =>
      tx
        .select({ type: userDocuments.type })
        .from(userDocuments)
        .where(eq(userDocuments.userId, made.child.userId)),
    );
    expect(documentsLeft).toHaveLength(6);
    const item = await reportOf(id);
    expect(item('ADDRESSES')).toEqual({ key: 'ADDRESSES', erased: 0, kept: 1, reason: 'SHARED' });
    expect(item('AADHAAR_CARD_SCAN')).toMatchObject({ erased: 1, kept: 1, reason: 'SHARED' });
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

    // Once that membership has ended, a new request erases them.
    await fx.asAdmin((tx) =>
      tx
        .update(memberships)
        .set({ deletedAt: new Date(), deletedBy: inst.userId })
        .where(eq(memberships.id, there.membershipId)),
    );
    const again = await approved(made.child, made, EVERYTHING, 'WITHDRAWN');
    await run(again);
    expect((await reportOf(again))('ADDRESSES')).toMatchObject({ erased: 1, kept: 0 });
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
    expect((await reportOf(id))('PHOTO')).toMatchObject({ kept: 3, reason: 'SHARED' });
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

  it('should fail while a record still uses a file, keep the file, and finish by a retry', async () => {
    const made = await home();
    const id = await approved(made.child, made);
    // The person's own account uses the same picture.
    await fx.asAdmin((tx) =>
      tx
        .update(userProfiles)
        .set({ profileImageFileId: made.fileIds.photo })
        .where(eq(userProfiles.userId, made.child.userId)),
    );
    await expect(run(id)).rejects.toMatchObject({ type: 'FILE_IN_USE', nonRetryable: true });
    await newRun().fail(inst.tenantId, id, 'FILE_IN_USE');
    expect(await remainingFiles([made.fileIds.photo])).toHaveLength(1);
    expect(await fx.requestRow(id)).toMatchObject({
      status: 'FAILED',
      failureCode: 'FILE_IN_USE',
      pendingFileIds: [made.fileIds.photo],
    });
    expect(emit).toHaveBeenCalledWith('DATA_ERASURE.failed', {
      tenantId: inst.tenantId,
      requestId: id,
      studentProfileId: made.child.id,
    });

    await fx.asAdmin((tx) =>
      tx
        .update(userProfiles)
        .set({ profileImageFileId: null })
        .where(eq(userProfiles.userId, made.child.userId)),
    );
    await run(id);
    expect(await remainingFiles([made.fileIds.photo])).toEqual([]);
    const row = await fx.requestRow(id);
    expect(row).toMatchObject({ status: 'COMPLETED', failureCode: null, pendingFileIds: [] });
    // Both runs count.
    expect(row.report?.filesRemoved).toBe(6);
    expect((await reportOf(id))('PHOTO')?.erased).toBe(4);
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
    await activities.completeErasure(input);
    expect((await fx.requestRow(id)).status).toBe('COMPLETED');
  });

  it('should not complete while a file is left', async () => {
    const made = await home();
    const id = await approved(made.child, made);
    const activities = createDataErasureActivities(newRun());
    const input = { tenantId: inst.tenantId, requestId: id };
    await activities.beginErasure(input);
    await activities.eraseItem(input, 'PHOTO');
    await expect(activities.completeErasure(input)).rejects.toThrow('The result was not stored');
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
    await expect(repo.erase(inst.tenantId, id, 'PHOTO')).rejects.toThrow('not part of this run');
    expect(await repo.begin(second.tenantId, id)).toBeNull();
    await repo.begin(inst.tenantId, id);
    for (const [tenantId, key] of [
      [inst.tenantId, 'ADDRESSES'],
      [second.tenantId, 'PHOTO'],
      [second.tenantId, 'ADDRESSES'],
    ] as const) {
      await expect(repo.erase(tenantId, id, key)).rejects.toThrow('not part of this run');
    }
    expect(await repo.pendingFiles(second.tenantId, id)).toEqual([]);
    expect(await repo.complete(second.tenantId, id)).toBeNull();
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
});
