/**
 * ROV-172: the retention job erases, in an institute that has set a period, the personal data of
 * enquiries and applications closed longer ago than that, and nothing else.
 */
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import {
  AcademicStatus,
  type AdmissionApplicationStatus,
  AdmissionType,
  type DataRetention,
  type EnquiryStatus,
  ERASED_PHONE,
  ERASED_TEXT,
  SocialCategory,
} from '@roviq/common-types';
import {
  academicYears,
  admissionApplications,
  applicationDocumentFiles,
  applicationDocuments,
  auditLogs,
  type DrizzleDB,
  enquiries,
  files,
  instituteConfigs,
  institutes,
  memberships,
  mkAdminCtx,
  SYSTEM_USER_ID,
  standards,
  studentProfiles,
  userDocumentFiles,
  userDocuments,
  users,
  withAdmin,
} from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { FakeStorageClient } from '@roviq/storage';
import { createMock } from '@roviq/testing';
import {
  createIntegrationApp,
  createTestInstitute,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../../app/app.module.ts';
import { FilePurgeRepository } from '../../../files/file-purge.repository.ts';
import { FileSweeper } from '../../../files/file-sweeper.ts';
import { RetentionErasureRepository } from '../retention-erasure.repository.ts';
import {
  RETENTION_BATCH_SIZE,
  RETENTION_MAX_BATCHES,
  RETENTION_MAX_FILES,
  RetentionErasure,
} from '../retention-erasure.ts';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const SECRET = 'Zubeida Retention';
/** 10:00 on 15 January 2026 in Asia/Kolkata. */
const NOW = new Date('2026-01-15T04:30:00.000Z');
const SIX_MONTHS_AGO = new Date('2025-07-15T04:30:00.000Z');
const NINETY_DAYS_AGO = new Date('2025-10-17T04:30:00.000Z');
const LONG_AGO = new Date('2020-01-01T00:00:00.000Z');
const second = (at: Date, by: number) => new Date(at.getTime() + by * 1000);

const BOTH: DataRetention = { closedEnquiryMonths: 6, nonAdmittedApplicationDays: 90 };
const PERSONAL = {
  studentName: SECRET,
  dateOfBirth: '2019-05-01',
  parentName: `${SECRET} parent`,
  parentPhone: '9812345678',
  parentEmail: 'zubeida@retention.test',
  referredBy: SECRET,
  previousSchool: 'Retention Institute',
  siblingAdmissionNo: 'ADM-77',
  specialNeeds: 'Needs a ramp',
  notes: 'Called twice',
};
const STATISTICS = {
  gender: 'FEMALE',
  classRequested: 'Class 1',
  parentRelation: 'MOTHER' as const,
  previousBoard: 'CBSE',
  siblingInSchool: true,
};
const ERASED = {
  studentName: ERASED_TEXT,
  dateOfBirth: null,
  parentName: ERASED_TEXT,
  parentPhone: ERASED_PHONE,
  parentEmail: null,
  referredBy: null,
  previousSchool: null,
  siblingAdmissionNo: null,
  specialNeeds: null,
  notes: null,
};

interface Side extends TestInstitute {
  yearId: string;
  standardId: string;
}

describe('retention job (ROV-172)', () => {
  let result: IntegrationAppResult;
  let side: Side;
  let storage: FakeStorageClient;
  let repo: RetentionErasureRepository;
  let job: RetentionErasure;

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx('test:retention'), fn);

  async function setUp(retention: DataRetention | null, timezone = 'Asia/Kolkata'): Promise<Side> {
    const inst = await createTestInstitute(result.db);
    return asAdmin(async (tx) => {
      await tx.update(institutes).set({ timezone }).where(eq(institutes.id, inst.tenantId));
      const [year] = await tx
        .insert(academicYears)
        .values({
          tenantId: inst.tenantId,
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
          tenantId: inst.tenantId,
          academicYearId: year.id,
          name: { en: 'Class 1' },
          numericOrder: 1,
          level: 'PRIMARY',
          ...BY,
        })
        .returning({ id: standards.id });
      const made = { ...inst, yearId: year.id, standardId: standard.id };
      await setRetention(made, retention, tx);
      return made;
    });
  }

  const setRetention = async (
    inst: TestInstitute,
    dataRetention: DataRetention | null,
    tx?: DrizzleDB,
  ) => {
    const write = (db: DrizzleDB) =>
      db
        .insert(instituteConfigs)
        .values({ tenantId: inst.tenantId, dataRetention, ...BY })
        .onConflictDoUpdate({
          target: instituteConfigs.tenantId,
          targetWhere: sql`${instituteConfigs.deletedAt} IS NULL`,
          set: { dataRetention },
        });
    await (tx ? write(tx) : asAdmin(write));
  };

  const addEnquiry = async (
    inst: Side,
    closedAt: Date | null,
    extra: Partial<typeof enquiries.$inferInsert> & { status?: EnquiryStatus } = {},
  ) => {
    const [row] = await asAdmin((tx) =>
      tx
        .insert(enquiries)
        .values({
          tenantId: inst.tenantId,
          ...PERSONAL,
          ...STATISTICS,
          status: 'LOST',
          closedAt,
          ...BY,
          ...extra,
        })
        .returning({ id: enquiries.id }),
    );
    return row.id;
  };

  const addApplication = async (
    inst: Side,
    closedAt: Date | null,
    extra: Partial<typeof admissionApplications.$inferInsert> & {
      status?: AdmissionApplicationStatus;
    } = {},
  ) => {
    const [row] = await asAdmin((tx) =>
      tx
        .insert(admissionApplications)
        .values({
          tenantId: inst.tenantId,
          academicYearId: inst.yearId,
          standardId: inst.standardId,
          formData: { studentName: SECRET, parentPhone: '9812345678' },
          rejectionReason: `${SECRET} failed the test`,
          testScore: '41.50',
          status: 'REJECTED',
          closedAt,
          ...BY,
          ...extra,
        })
        .returning({ id: admissionApplications.id }),
    );
    return row.id;
  };

  async function addFile(inst: Side) {
    const id = randomUUID();
    const objectKey = `institutes/${inst.tenantId}/application-document/${id}.pdf`;
    await asAdmin((tx) =>
      tx.insert(files).values({
        id,
        tenantId: inst.tenantId,
        visibility: 'PRIVATE',
        purpose: 'APPLICATION_DOCUMENT',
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
    return { id, objectKey };
  }

  async function addDocument(inst: Side, applicationId: string, deletedAt: Date | null = null) {
    const file = await addFile(inst);
    const documentId = await asAdmin(async (tx) => {
      const [document] = await tx
        .insert(applicationDocuments)
        .values({
          tenantId: inst.tenantId,
          applicationId,
          type: 'BIRTH_CERTIFICATE',
          rejectionReason: `${SECRET} is blurred`,
          deletedAt,
          ...BY,
        })
        .returning({ id: applicationDocuments.id });
      await tx.insert(applicationDocumentFiles).values({
        tenantId: inst.tenantId,
        documentId: document.id,
        fileId: file.id,
        position: 0,
        deletedAt,
        ...BY,
      });
      return document.id;
    });
    return { ...file, documentId };
  }

  const enquiry = async (id: string) => {
    const [row] = await asAdmin((tx) =>
      tx
        .select({
          studentName: enquiries.studentName,
          dateOfBirth: enquiries.dateOfBirth,
          parentName: enquiries.parentName,
          parentPhone: enquiries.parentPhone,
          parentEmail: enquiries.parentEmail,
          referredBy: enquiries.referredBy,
          previousSchool: enquiries.previousSchool,
          siblingAdmissionNo: enquiries.siblingAdmissionNo,
          specialNeeds: enquiries.specialNeeds,
          notes: enquiries.notes,
          gender: enquiries.gender,
          classRequested: enquiries.classRequested,
          parentRelation: enquiries.parentRelation,
          previousBoard: enquiries.previousBoard,
          siblingInSchool: enquiries.siblingInSchool,
          status: enquiries.status,
          closedAt: enquiries.closedAt,
          erasedAt: enquiries.personalDataErasedAt,
          deletedAt: enquiries.deletedAt,
          version: enquiries.version,
        })
        .from(enquiries)
        .where(eq(enquiries.id, id)),
    );
    assert(row);
    return row;
  };

  const application = async (id: string) => {
    const [row] = await asAdmin((tx) =>
      tx
        .select({
          formData: admissionApplications.formData,
          rejectionReason: admissionApplications.rejectionReason,
          testScore: admissionApplications.testScore,
          status: admissionApplications.status,
          erasedAt: admissionApplications.personalDataErasedAt,
          version: admissionApplications.version,
        })
        .from(admissionApplications)
        .where(eq(admissionApplications.id, id)),
    );
    assert(row);
    return row;
  };

  const isEnquiryErased = async (id: string) => (await enquiry(id)).studentName === ERASED_TEXT;
  const isApplicationErased = async (id: string) =>
    Object.keys((await application(id)).formData).length === 0;
  const fileExists = async (id: string) =>
    (await asAdmin((tx) => tx.select({ id: files.id }).from(files).where(eq(files.id, id))))
      .length === 1;

  const addStudent = () =>
    asAdmin(async (tx) => {
      const name = `ret_${randomUUID().slice(0, 12)}`;
      const [user] = await tx
        .insert(users)
        .values({
          email: `${name}@test.local`,
          username: name,
          passwordHash: 'not-a-hash',
          ...BY,
        })
        .returning({ id: users.id });
      const [membership] = await tx
        .insert(memberships)
        .values({
          userId: user.id,
          roleId: side.roleId,
          tenantId: side.tenantId,
          abilities: [],
          ...BY,
        })
        .returning({ id: memberships.id });
      const [student] = await tx
        .insert(studentProfiles)
        .values({
          tenantId: side.tenantId,
          userId: user.id,
          membershipId: membership.id,
          admissionNumber: `RET-${randomUUID().slice(0, 8)}`,
          admissionDate: '2025-04-01',
          admissionType: AdmissionType.NEW,
          academicStatus: AcademicStatus.ENROLLED,
          socialCategory: SocialCategory.GENERAL,
          ...BY,
        })
        .returning({ id: studentProfiles.id });
      return { studentId: student.id, userId: user.id };
    });

  const newSweeper = () =>
    new FileSweeper(
      new FilePurgeRepository(result.db, 'test:retention'),
      storage,
      new Logger('RetentionTest'),
    );

  const run = (inst: Side = side) => job.eraseInstitute(inst.tenantId, NOW);

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
  });
  afterAll(async () => {
    await result?.close();
  });
  beforeEach(async () => {
    storage = new FakeStorageClient();
    repo = new RetentionErasureRepository(result.db);
    job = new RetentionErasure(repo, newSweeper(), new Logger('RetentionTest'));
    side = await setUp(BOTH);
  });

  describe('what is erased', () => {
    it('should overwrite the personal columns of an enquiry and keep the rest', async () => {
      const id = await addEnquiry(side, LONG_AGO);
      const before = await enquiry(id);

      expect(await run()).toEqual({ enquiries: 1, applications: 0, files: 0 });

      expect(await enquiry(id)).toEqual({
        ...before,
        ...ERASED,
        ...STATISTICS,
        erasedAt: NOW,
        version: before.version + 1,
      });
    });

    it('should empty an application, remove its documents with their files, and keep the rest', async () => {
      const id = await addApplication(side, LONG_AGO);
      const live = await addDocument(side, id);
      const removedEarlier = await addDocument(side, id, LONG_AGO);
      const before = await application(id);

      expect(await run()).toEqual({ enquiries: 0, applications: 1, files: 2 });

      expect(await application(id)).toEqual({
        ...before,
        formData: {},
        rejectionReason: null,
        erasedAt: NOW,
        version: before.version + 1,
      });
      for (const document of [live, removedEarlier]) {
        expect(await fileExists(document.id)).toBe(false);
        expect(storage.has('private', document.objectKey)).toBe(false);
      }
      const documents = await asAdmin((tx) =>
        tx
          .select({
            deletedAt: applicationDocuments.deletedAt,
            reason: applicationDocuments.rejectionReason,
          })
          .from(applicationDocuments)
          .where(eq(applicationDocuments.applicationId, id))
          .orderBy(applicationDocuments.deletedAt),
      );
      expect(documents).toEqual([
        { deletedAt: LONG_AGO, reason: null },
        { deletedAt: NOW, reason: null },
      ]);
    });

    it.each(['LOST', 'DROPPED'] as const)('should erase a %s enquiry', async (status) => {
      const id = await addEnquiry(side, LONG_AGO, { status });
      await run();
      expect(await isEnquiryErased(id)).toBe(true);
    });

    it.each(['REJECTED', 'WITHDRAWN', 'EXPIRED'] as const)(
      'should erase a %s application',
      async (status) => {
        const id = await addApplication(side, LONG_AGO, { status });
        await run();
        expect(await isApplicationErased(id)).toBe(true);
      },
    );

    it('should erase rows in the trash and leave them there', async () => {
      const inTrash = await addEnquiry(side, LONG_AGO, { deletedAt: LONG_AGO });
      const applicationInTrash = await addApplication(side, LONG_AGO, { deletedAt: LONG_AGO });
      await run();
      expect(await enquiry(inTrash)).toMatchObject({ ...ERASED, deletedAt: LONG_AGO });
      expect(await isApplicationErased(applicationInTrash)).toBe(true);
    });

    it('should erase again what was typed into an erased row', async () => {
      const id = await addEnquiry(side, LONG_AGO);
      await run();
      await asAdmin((tx) =>
        tx.update(enquiries).set({ notes: SECRET }).where(eq(enquiries.id, id)),
      );
      expect(await run()).toMatchObject({ enquiries: 1 });
      expect((await enquiry(id)).notes).toBeNull();
    });

    const SENTINELS = {
      studentName: ERASED_TEXT,
      parentName: ERASED_TEXT,
      parentPhone: ERASED_PHONE,
    };
    const EMPTY = {
      dateOfBirth: null,
      parentEmail: null,
      referredBy: null,
      previousSchool: null,
      siblingAdmissionNo: null,
      specialNeeds: null,
      notes: null,
    };

    it.each(Object.keys(PERSONAL) as (keyof typeof PERSONAL)[])(
      'should find an enquiry that holds only %s',
      async (column) => {
        const id = await addEnquiry(side, LONG_AGO, {
          ...SENTINELS,
          ...EMPTY,
          [column]: PERSONAL[column],
        });
        expect(await run()).toMatchObject({ enquiries: 1 });
        expect(await enquiry(id)).toMatchObject(ERASED);
        expect(await run()).toMatchObject({ enquiries: 0 });
      },
    );

    it('should find an application that holds only the rejection text of a removed document', async () => {
      const id = await addApplication(side, LONG_AGO, { formData: {}, rejectionReason: null });
      const { documentId } = await addDocument(side, id, LONG_AGO);
      expect(await run()).toMatchObject({ applications: 1 });
      const [document] = await asAdmin((tx) =>
        tx
          .select({ reason: applicationDocuments.rejectionReason })
          .from(applicationDocuments)
          .where(eq(applicationDocuments.id, documentId)),
      );
      expect(document.reason).toBeNull();
    });

    it.each([
      ['a reason', { rejectionReason: 'x' }],
      ['form data', { formData: { a: 1 } }],
    ])('should find an application that holds only %s', async (_label, held) => {
      const id = await addApplication(side, LONG_AGO, {
        formData: {},
        rejectionReason: null,
        ...held,
      });
      expect(await run()).toMatchObject({ applications: 1 });
      expect(await application(id)).toMatchObject({ formData: {}, rejectionReason: null });
    });

    it('should find an application that holds only a document', async () => {
      const id = await addApplication(side, LONG_AGO, { formData: {}, rejectionReason: null });
      const document = await addDocument(side, id);
      expect(await run()).toEqual({ enquiries: 0, applications: 1, files: 1 });
      expect(await fileExists(document.id)).toBe(false);
    });
  });

  describe('when a row is due', () => {
    it('should erase an enquiry at the end of the period, not a second before', async () => {
      const due = await addEnquiry(side, SIX_MONTHS_AGO);
      const early = await addEnquiry(side, second(SIX_MONTHS_AGO, 1));
      await run();
      expect(await isEnquiryErased(due)).toBe(true);
      expect(await isEnquiryErased(early)).toBe(false);
    });

    it('should erase an application at the end of the period, not a second before', async () => {
      const due = await addApplication(side, NINETY_DAYS_AGO);
      const early = await addApplication(side, second(NINETY_DAYS_AGO, 1));
      await run();
      expect(await isApplicationErased(due)).toBe(true);
      expect(await isApplicationErased(early)).toBe(false);
    });

    it("should count the months on the institute's calendar", async () => {
      // 31 August 23:00 in Kiritimati (UTC+14) is 31 August 09:00 UTC; six months on is the end
      // of February there. In UTC the same moment would be due 14 hours apart from a UTC reading.
      const east = await setUp(BOTH, 'Pacific/Kiritimati');
      const closed = new Date('2025-08-31T09:00:00.000Z');
      const id = await addEnquiry(east, closed);
      await job.eraseInstitute(east.tenantId, new Date('2026-02-28T08:59:59.000Z'));
      expect(await isEnquiryErased(id)).toBe(false);
      await job.eraseInstitute(east.tenantId, new Date('2026-02-28T09:00:00.000Z'));
      expect(await isEnquiryErased(id)).toBe(true);

      // 30 August 20:00 UTC is already 31 August there, so it ends with the same last day of
      // February; counted in UTC it would run to 28 February 20:00 UTC, a day later.
      const overMidnight = await addEnquiry(east, new Date('2025-08-30T20:00:00.000Z'));
      await job.eraseInstitute(east.tenantId, new Date('2026-02-27T19:59:59.000Z'));
      expect(await isEnquiryErased(overMidnight)).toBe(false);
      await job.eraseInstitute(east.tenantId, new Date('2026-02-27T20:00:00.000Z'));
      expect(await isEnquiryErased(overMidnight)).toBe(true);
    });

    it('should count from the last time the row was closed', async () => {
      const id = await addEnquiry(side, LONG_AGO);
      const set = (status: EnquiryStatus) =>
        asAdmin((tx) => tx.update(enquiries).set({ status }).where(eq(enquiries.id, id)));
      await set('CONTACTED');
      await run();
      expect(await isEnquiryErased(id)).toBe(false);
      await set('LOST');
      // Closed again today by the real clock, which is after NOW.
      await run();
      expect(await isEnquiryErased(id)).toBe(false);
    });
  });

  describe('an enquiry whose application was not admitted', () => {
    const DAYS_ONLY: DataRetention = { closedEnquiryMonths: null, nonAdmittedApplicationDays: 90 };
    const CONVERTED = { status: 'APPLICATION_SUBMITTED' as const, updatedAt: LONG_AGO };

    beforeEach(() => setRetention(side, DAYS_ONLY));

    const link = async (
      enquiryId: string,
      closedAt: Date | null,
      extra: Parameters<typeof addApplication>[2] = {},
    ) => addApplication(side, closedAt, { enquiryId, ...extra });

    it.each(['REJECTED', 'WITHDRAWN', 'EXPIRED'] as const)(
      'should be erased when the application is %s, and keep its status',
      async (status) => {
        const id = await addEnquiry(side, null, CONVERTED);
        await link(id, LONG_AGO, { status });
        expect(await run()).toMatchObject({ enquiries: 1, applications: 1 });
        expect(await enquiry(id)).toMatchObject({ ...ERASED, status: 'APPLICATION_SUBMITTED' });
        expect(await run()).toMatchObject({ enquiries: 0 });
      },
    );

    it('should be erased when only the enquiry names the application', async () => {
      const applicationId = await addApplication(side, LONG_AGO);
      const id = await addEnquiry(side, null, {
        ...CONVERTED,
        convertedToApplicationId: applicationId,
      });
      await run();
      expect(await isEnquiryErased(id)).toBe(true);
    });

    it('should count from the last of its applications, to the second', async () => {
      const due = await addEnquiry(side, null, CONVERTED);
      await link(due, LONG_AGO);
      await link(due, NINETY_DAYS_AGO);
      const early = await addEnquiry(side, null, CONVERTED);
      await link(early, LONG_AGO);
      await link(early, second(NINETY_DAYS_AGO, 1));
      await run();
      expect(await isEnquiryErased(due)).toBe(true);
      expect(await isEnquiryErased(early)).toBe(false);
    });

    it('should be left when somebody worked on it within the period', async () => {
      const due = await addEnquiry(side, null, { ...CONVERTED, updatedAt: NINETY_DAYS_AGO });
      await link(due, LONG_AGO);
      const contacted = await addEnquiry(side, null, {
        status: 'CONTACTED',
        updatedAt: second(NINETY_DAYS_AGO, 1),
      });
      await link(contacted, LONG_AGO);
      await run();
      expect(await isEnquiryErased(due)).toBe(true);
      expect(await isEnquiryErased(contacted)).toBe(false);
    });

    it('should be left while a follow-up is planned for today or later', async () => {
      const dates = ['2026-01-14', '2026-01-15', '2026-02-01'];
      const ids = [];
      for (const followUpDate of dates) {
        const id = await addEnquiry(side, null, { ...CONVERTED, followUpDate });
        await link(id, LONG_AGO);
        ids.push(id);
      }
      await run();
      expect(await Promise.all(ids.map(isEnquiryErased))).toEqual([true, false, false]);
    });

    it("should take today from the institute's calendar", async () => {
      // 14 January 23:00 UTC is 15 January in Kiritimati: a follow-up of the 14th is past there.
      const east = await setUp(DAYS_ONLY, 'Pacific/Kiritimati');
      const id = await addEnquiry(east, null, { ...CONVERTED, followUpDate: '2026-01-14' });
      await addApplication(east, LONG_AGO, { enquiryId: id });
      await job.eraseInstitute(east.tenantId, new Date('2026-01-14T09:59:59.000Z'));
      expect(await isEnquiryErased(id)).toBe(false);
      await job.eraseInstitute(east.tenantId, new Date('2026-01-14T10:00:00.000Z'));
      expect(await isEnquiryErased(id)).toBe(true);
    });

    it('should be left while one of two applications is open', async () => {
      const id = await addEnquiry(side, null, CONVERTED);
      await link(id, LONG_AGO);
      await link(id, null, { status: 'UNDER_REVIEW' });
      await run();
      expect(await isEnquiryErased(id)).toBe(false);
    });

    it('should be left when an application is linked to a student', async () => {
      const { studentId } = await addStudent();
      const id = await addEnquiry(side, null, CONVERTED);
      await link(id, LONG_AGO);
      await link(id, LONG_AGO, { studentProfileId: studentId });
      await run();
      expect(await isEnquiryErased(id)).toBe(false);
    });

    it('should be left when it is ENROLLED', async () => {
      const id = await addEnquiry(side, null, { status: 'ENROLLED', updatedAt: LONG_AGO });
      await link(id, LONG_AGO);
      await run();
      expect(await isEnquiryErased(id)).toBe(false);
    });

    it('should be left when it has no application', async () => {
      const id = await addEnquiry(side, null, CONVERTED);
      await run();
      expect(await isEnquiryErased(id)).toBe(false);
    });

    it('should be left when only the enquiry period is on', async () => {
      await setRetention(side, { closedEnquiryMonths: 6, nonAdmittedApplicationDays: null });
      const id = await addEnquiry(side, null, CONVERTED);
      await link(id, LONG_AGO);
      await run();
      expect(await isEnquiryErased(id)).toBe(false);
    });

    it('should be erased again after the job when something was typed into it', async () => {
      const id = await addEnquiry(side, null, CONVERTED);
      await link(id, LONG_AGO);
      await run();
      // Both the job and this write set updated_at to the real clock, long after NOW.
      await asAdmin((tx) =>
        tx.update(enquiries).set({ notes: SECRET }).where(eq(enquiries.id, id)),
      );
      expect(await run()).toMatchObject({ enquiries: 1 });
      expect((await enquiry(id)).notes).toBeNull();
    });
  });

  describe('a row that stopped being due after it was picked', () => {
    class RacingRepository extends RetentionErasureRepository {
      afterPick: () => Promise<void> = async () => {};
      /** Put among the picked applications, due or not. */
      stalePick: string[] = [];
      protected override async pickEnquiries(
        ...args: Parameters<RetentionErasureRepository['pickEnquiries']>
      ) {
        const ids = await super.pickEnquiries(...args);
        await this.afterPick();
        return ids;
      }
      protected override async pickApplications(
        ...args: Parameters<RetentionErasureRepository['pickApplications']>
      ) {
        return [...(await super.pickApplications(...args)), ...this.stalePick];
      }
    }

    it('should leave an enquiry whose application was opened in between', async () => {
      const racing = new RacingRepository(result.db);
      const kept = await addEnquiry(side, LONG_AGO);
      const applicationId = await addApplication(side, NOW, { enquiryId: kept });
      const erased = await addEnquiry(side, LONG_AGO);
      racing.afterPick = async () => {
        await asAdmin((tx) =>
          tx
            .update(admissionApplications)
            .set({ status: 'SUBMITTED' })
            .where(eq(admissionApplications.id, applicationId)),
        );
      };
      expect(await racing.eraseEnquiries(side.tenantId, NOW, 10)).toBe(1);
      expect(await isEnquiryErased(erased)).toBe(true);
      expect(await isEnquiryErased(kept)).toBe(false);
    });

    it('should leave an application that is not due, and its documents', async () => {
      const racing = new RacingRepository(result.db);
      const due = await addApplication(side, LONG_AGO);
      const open = await addApplication(side, null, { status: 'OFFER_MADE' });
      const document = await addDocument(side, open);
      racing.stalePick = [open];
      const before = await application(open);

      expect(await racing.eraseApplications(side.tenantId, NOW, 10)).toBe(1);

      expect(await isApplicationErased(due)).toBe(true);
      expect(await application(open)).toEqual(before);
      const [row] = await asAdmin((tx) =>
        tx
          .select({
            deletedAt: applicationDocuments.deletedAt,
            reason: applicationDocuments.rejectionReason,
          })
          .from(applicationDocuments)
          .where(eq(applicationDocuments.id, document.documentId)),
      );
      expect(row).toEqual({ deletedAt: null, reason: `${SECRET} is blurred` });
    });
  });

  describe('what is never touched', () => {
    it.each(['NEW', 'CONTACTED', 'OFFER_MADE', 'FEE_PAID', 'ENROLLED'] as const)(
      'should leave a %s enquiry',
      async (status) => {
        const id = await addEnquiry(side, null, { status });
        const before = await enquiry(id);
        await run();
        expect(await enquiry(id)).toEqual(before);
      },
    );

    it.each(['SUBMITTED', 'OFFER_MADE', 'WAITLISTED', 'FEE_PAID', 'ENROLLED'] as const)(
      'should leave a %s application and its documents',
      async (status) => {
        const id = await addApplication(side, null, { status });
        const document = await addDocument(side, id);
        const before = await application(id);
        await run();
        expect(await application(id)).toEqual(before);
        expect(await fileExists(document.id)).toBe(true);
      },
    );

    it('should leave an application linked to a student, whatever its status', async () => {
      const { studentId } = await addStudent();
      const id = await addApplication(side, LONG_AGO, { studentProfileId: studentId });
      const document = await addDocument(side, id);
      const enquiryId = await addEnquiry(side, LONG_AGO, { convertedToApplicationId: id });
      const before = await application(id);
      await run();
      expect(await application(id)).toEqual(before);
      expect(await fileExists(document.id)).toBe(true);
      expect(await isEnquiryErased(enquiryId)).toBe(false);
    });

    it.each(['SUBMITTED', 'ENROLLED'] as const)(
      'should leave a closed enquiry converted to an application that is %s',
      async (status) => {
        const applicationId = await addApplication(side, null, { status });
        const id = await addEnquiry(side, LONG_AGO, { convertedToApplicationId: applicationId });
        await run();
        expect(await isEnquiryErased(id)).toBe(false);
      },
    );

    it('should leave the files of an application that is not due, removed documents included', async () => {
      const id = await addApplication(side, second(NINETY_DAYS_AGO, 1));
      const removed = await addDocument(side, id, LONG_AGO);
      expect(await run()).toEqual({ enquiries: 0, applications: 0, files: 0 });
      expect(await fileExists(removed.id)).toBe(true);
    });

    it('should leave a closed enquiry an open application names', async () => {
      const id = await addEnquiry(side, LONG_AGO);
      await addApplication(side, null, { status: 'UNDER_REVIEW', enquiryId: id });
      await run();
      expect(await isEnquiryErased(id)).toBe(false);
    });

    it('should erase a closed enquiry whose application did not lead to an admission', async () => {
      const id = await addEnquiry(side, LONG_AGO);
      await addApplication(side, NOW, { status: 'REJECTED', enquiryId: id });
      await run();
      expect(await isEnquiryErased(id)).toBe(true);
    });

    it('should leave every other institute alone', async () => {
      const other = await setUp(BOTH);
      const theirs = await addEnquiry(other, LONG_AGO);
      const theirApplication = await addApplication(other, LONG_AGO);
      const theirDocument = await addDocument(other, theirApplication);
      const mine = await addEnquiry(side, LONG_AGO);

      await run(side);

      expect(await isEnquiryErased(mine)).toBe(true);
      expect(await isEnquiryErased(theirs)).toBe(false);
      expect(await isApplicationErased(theirApplication)).toBe(false);
      expect(await fileExists(theirDocument.id)).toBe(true);
    });

    it('should keep a file another record still uses', async () => {
      const { userId } = await addStudent();
      const id = await addApplication(side, LONG_AGO);
      const document = await addDocument(side, id);
      await asAdmin(async (tx) => {
        const [copy] = await tx
          .insert(userDocuments)
          .values({ tenantId: side.tenantId, userId, type: 'BIRTH_CERTIFICATE', ...BY })
          .returning({ id: userDocuments.id });
        await tx.insert(userDocumentFiles).values({
          tenantId: side.tenantId,
          documentId: copy.id,
          fileId: document.id,
          position: 0,
          ...BY,
        });
      });

      expect(await run()).toEqual({ enquiries: 0, applications: 1, files: 0 });

      const [file] = await asAdmin((tx) =>
        tx.select({ status: files.status }).from(files).where(eq(files.id, document.id)),
      );
      expect(file).toEqual({ status: 'READY' });
      expect(storage.has('private', document.objectKey)).toBe(true);
    });
  });

  describe('off', () => {
    it.each([
      ['never set', null],
      ['both off', { closedEnquiryMonths: null, nonAdmittedApplicationDays: null }],
    ])('should touch nothing when the periods are %s', async (_label, setting) => {
      await setRetention(side, setting);
      const id = await addEnquiry(side, LONG_AGO);
      const applicationId = await addApplication(side, LONG_AGO);
      expect(await repo.tenantsWithRetention()).not.toContain(side.tenantId);
      // Even when the institute is named all the same.
      expect(await run()).toEqual({ enquiries: 0, applications: 0, files: 0 });
      expect(await isEnquiryErased(id)).toBe(false);
      expect(await isApplicationErased(applicationId)).toBe(false);
    });

    it('should apply only the period that is on', async () => {
      await setRetention(side, { closedEnquiryMonths: 6, nonAdmittedApplicationDays: null });
      const id = await addEnquiry(side, LONG_AGO);
      const applicationId = await addApplication(side, LONG_AGO);
      await run();
      expect(await isEnquiryErased(id)).toBe(true);
      expect(await isApplicationErased(applicationId)).toBe(false);

      await setRetention(side, { closedEnquiryMonths: null, nonAdmittedApplicationDays: 90 });
      const second = await addEnquiry(side, LONG_AGO);
      await run();
      expect(await isEnquiryErased(second)).toBe(false);
      expect(await isApplicationErased(applicationId)).toBe(true);
    });

    it('should list the institutes with a period and no others', async () => {
      const off = await setUp(null);
      const one = await setUp({ closedEnquiryMonths: 12, nonAdmittedApplicationDays: null });
      const listed = await repo.tenantsWithRetention();
      expect(listed).toEqual(expect.arrayContaining([side.tenantId, one.tenantId]));
      expect(listed).not.toContain(off.tenantId);
    });

    it('should stop when the periods are switched off in the middle of a run', async () => {
      const first = await addEnquiry(side, LONG_AGO);
      const second = await addEnquiry(side, LONG_AGO);
      expect(await repo.eraseEnquiries(side.tenantId, NOW, 1)).toBe(1);
      await setRetention(side, null);
      expect(await repo.eraseEnquiries(side.tenantId, NOW, 1)).toBe(0);
      const erased = await Promise.all([first, second].map(isEnquiryErased));
      expect(erased.filter(Boolean)).toHaveLength(1);
    });

    it('should wait for a save in progress and follow what it stored', async () => {
      const id = await addEnquiry(side, LONG_AGO);
      let batch: Promise<number> | undefined;
      await asAdmin(async (tx) => {
        await tx
          .update(instituteConfigs)
          .set({ dataRetention: null })
          .where(eq(instituteConfigs.tenantId, side.tenantId));
        batch = repo.eraseEnquiries(side.tenantId, NOW, 1);
        const outcome = await Promise.race([
          batch,
          new Promise((resolve) => setTimeout(() => resolve('waiting'), 300)),
        ]);
        expect(outcome).toBe('waiting');
      });
      expect(await batch).toBe(0);
      expect(await isEnquiryErased(id)).toBe(false);
    });
  });

  describe('runs', () => {
    it('should do nothing the second time', async () => {
      const id = await addEnquiry(side, LONG_AGO);
      const applicationId = await addApplication(side, LONG_AGO);
      await addDocument(side, applicationId);
      await run();
      const before = [await enquiry(id), await application(applicationId)];
      expect(await run()).toEqual({ enquiries: 0, applications: 0, files: 0 });
      expect([await enquiry(id), await application(applicationId)]).toEqual(before);
    });

    it('should stop at the bound and finish in the next run', async () => {
      const bound = RETENTION_BATCH_SIZE * RETENTION_MAX_BATCHES;
      await asAdmin((tx) =>
        tx.insert(enquiries).values(
          Array.from({ length: bound + 3 }, () => ({
            tenantId: side.tenantId,
            ...PERSONAL,
            ...STATISTICS,
            status: 'LOST' as const,
            closedAt: LONG_AGO,
            ...BY,
          })),
        ),
      );
      expect(await run()).toMatchObject({ enquiries: bound });
      expect(await run()).toMatchObject({ enquiries: 3 });
    });

    it('should purge the files in the next run when storage failed', async () => {
      const id = await addApplication(side, LONG_AGO);
      const document = await addDocument(side, id);
      const broken = vi.spyOn(storage, 'delete').mockRejectedValue(new Error('unavailable'));
      await expect(run()).rejects.toThrow('Retention failed for: files');
      expect(await isApplicationErased(id)).toBe(true);
      expect(await fileExists(document.id)).toBe(true);

      broken.mockRestore();
      expect(await run()).toEqual({ enquiries: 0, applications: 0, files: 1 });
      expect(await fileExists(document.id)).toBe(false);
    });

    it('should remove the other files when one fails, and fail at the end', async () => {
      const id = await addApplication(side, LONG_AGO);
      const documents: Awaited<ReturnType<typeof addDocument>>[] = [];
      for (let i = 0; i < 4; i++) documents.push(await addDocument(side, id));
      const real = storage.delete.bind(storage);
      const broken = vi.spyOn(storage, 'delete').mockImplementation(async (bucket, keys) => {
        if (keys.some((key) => key.includes(documents[0].id))) throw new Error('unavailable');
        return real(bucket, keys);
      });

      await expect(run()).rejects.toThrow('Retention failed for: files');
      const left = await Promise.all(documents.map((document) => fileExists(document.id)));
      expect(left).toEqual([true, false, false, false]);

      broken.mockRestore();
      expect(await run()).toEqual({ enquiries: 0, applications: 0, files: 1 });
    });

    it('should go past files in use and past a failed file, page after page', async () => {
      const pages = Array.from({ length: RETENTION_BATCH_SIZE * 7 }, (_, i) => ({
        id: String(i).padStart(4, '0'),
        fileId: `file-${i}`,
      }));
      const pager = {
        eraseEnquiries: async () => 0,
        eraseApplications: async () => 0,
        unpurgedPages: async (_tenant: string, after: string | null, limit: number) =>
          pages.filter((page) => after === null || page.id > after).slice(0, limit),
      };
      const inUse = new Set(pages.slice(0, RETENTION_BATCH_SIZE * 6).map((page) => page.fileId));
      const purged: string[] = [];
      const purge = vi.fn(async ([fileId]: string[]) => {
        if (inUse.has(fileId)) return { removed: [], inUse: [fileId], missing: [] };
        if (fileId === 'file-600') throw new Error('unavailable');
        purged.push(fileId);
        return { removed: [fileId], inUse: [], missing: [] };
      });
      const paged = new RetentionErasure(
        createMock<RetentionErasureRepository>(pager),
        { purge },
        { log: vi.fn(), error: vi.fn() },
      );
      await expect(paged.eraseInstitute(side.tenantId, NOW)).rejects.toThrow('files');
      expect(purged).toEqual(pages.slice(601).map((page) => page.fileId));
    });

    it('should handle no more files in one attempt than the bound', async () => {
      const purge = vi.fn(async ([fileId]: string[]) => ({
        removed: [fileId],
        inUse: [],
        missing: [],
      }));
      const endless = new RetentionErasure(
        createMock<RetentionErasureRepository>({
          eraseEnquiries: async () => 0,
          eraseApplications: async () => 0,
          unpurgedPages: async (_tenant: string, _after: string | null, limit: number) =>
            Array.from({ length: limit }, () => ({ id: randomUUID(), fileId: randomUUID() })),
        }),
        { purge },
        { log: vi.fn(), error: vi.fn() },
      );
      expect(await endless.eraseInstitute(side.tenantId, NOW)).toMatchObject({
        files: RETENTION_MAX_FILES,
      });
      expect(purge).toHaveBeenCalledTimes(RETENTION_MAX_FILES);
    });

    it('should go on with the other kinds when one fails, log the error and name the kind', async () => {
      const failure = new Error('enquiries are locked');
      vi.spyOn(repo, 'eraseEnquiries').mockRejectedValue(failure);
      const error = vi.fn();
      const id = await addApplication(side, LONG_AGO);
      const document = await addDocument(side, id);
      const failing = new RetentionErasure(repo, newSweeper(), { log: vi.fn(), error });
      await expect(failing.eraseInstitute(side.tenantId, NOW)).rejects.toThrow(
        /^Retention failed for: enquiries$/,
      );
      expect(await isApplicationErased(id)).toBe(true);
      expect(await fileExists(document.id)).toBe(false);
      expect(error).toHaveBeenCalledExactlyOnceWith(
        { err: failure, tenantId: side.tenantId },
        'Retention: enquiries failed',
      );
    });

    it('should leave a row somebody is editing to the next run', async () => {
      const id = await addEnquiry(side, LONG_AGO);
      await asAdmin(async (tx) => {
        await tx
          .select({ id: enquiries.id })
          .from(enquiries)
          .where(eq(enquiries.id, id))
          .for('update');
        expect(await run()).toMatchObject({ enquiries: 0 });
      });
      expect(await run()).toMatchObject({ enquiries: 1 });
    });

    it('should tell nothing it erased to logs, events or the audit log', async () => {
      const emit = vi.spyOn(result.app.get(EventBusService), 'emit').mockImplementation(() => {});
      const lines: unknown[] = [];
      const logger = {
        log: (...args: unknown[]) => lines.push(args),
        warn: (...args: unknown[]) => lines.push(args),
        error: (...args: unknown[]) => lines.push(args),
      };
      const enquiryId = await addEnquiry(side, LONG_AGO);
      const applicationId = await addApplication(side, LONG_AGO);
      await addDocument(side, applicationId);
      vi.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('unavailable'));
      const quiet = new RetentionErasure(
        repo,
        new FileSweeper(new FilePurgeRepository(result.db, 'test:retention'), storage, logger),
        logger,
      );
      await quiet.eraseInstitute(side.tenantId, NOW).catch((err) => lines.push(String(err)));
      await quiet.eraseInstitute(side.tenantId, NOW);

      expect(lines.length).toBeGreaterThan(0);
      for (const secret of Object.values(PERSONAL)) {
        expect(JSON.stringify(lines)).not.toContain(secret);
      }
      expect(emit).not.toHaveBeenCalled();
      const audited = await asAdmin((tx) =>
        tx
          .select({ id: auditLogs.id })
          .from(auditLogs)
          .where(inArray(auditLogs.entityId, [enquiryId, applicationId])),
      );
      expect(audited).toEqual([]);
      emit.mockRestore();
    });
  });
});
