import {
  ERASED_TEXT,
  ERASURE_ERASES_IDENTIFIER,
  ERASURE_ROW_OF_DOCUMENT,
  ERASURE_STATE_OF_STATUS,
  type ErasureKeepReason,
  type ErasureRowKey,
  RETENTION_APPLICATION_STATUSES,
  USER_DOCUMENT_TYPE_VALUES,
  USER_IDENTIFIER_TYPE_VALUES,
} from '@roviq/common-types';
import {
  admissionApplications,
  applicationDocumentFiles,
  applicationDocuments,
  type DrizzleDB,
  enquiries,
  guardianProfiles,
  leaveFiles,
  leaves,
  notifications,
  SYSTEM_USER_ID,
  studentProfiles,
  tenantUserProfiles,
  userAddresses,
  userDocumentFiles,
  userDocuments,
  userIdentifiers,
} from '@roviq/database';
import { and, count, eq, inArray, isNotNull, isNull, ne, or, type SQL, sql } from 'drizzle-orm';
import { ERASED_APPLICATION, ERASED_ENQUIRY, enquiryHoldsPersonalData } from './retention-rows';

/** Whose data is erased. Read from the request's own student row under the institute's context. */
export interface ErasureSubject {
  tenantId: string;
  studentProfileId: string;
  userId: string;
  membershipId: string;
}

/** What one step did. `fileIds` have lost their last reference here and are purged afterwards. */
export interface ErasureOutcome {
  erased: number;
  kept: number;
  reason: ErasureKeepReason | null;
  fileIds: string[];
}

/**
 * One transaction. `institute` runs as the institute under row security. `admin` is for deletes
 * the institute role cannot do: every statement is bounded by the institute, or by the student's
 * user for tables that belong to a person.
 */
export interface ErasureStep {
  as: 'institute' | 'admin';
  run(tx: DrizzleDB, subject: ErasureSubject): Promise<ErasureOutcome>;
}

/**
 * The condition that a row of a person is nobody else's. A person-level row is shared with every
 * membership of the person; a row of the institute with the person's other roles there (a former
 * student who teaches here). Written out: drizzle drops table names in a one-table statement.
 */
const otherMembership = (subject: ErasureSubject) => sql`EXISTS (
  SELECT 1 FROM memberships m
   WHERE m.user_id = ${subject.userId}::uuid AND m.id <> ${subject.membershipId}::uuid
     AND m.deleted_at IS NULL)`;
const otherRoleHere = (subject: ErasureSubject) => sql`EXISTS (
  SELECT 1 FROM memberships m
   WHERE m.user_id = ${subject.userId}::uuid AND m.id <> ${subject.membershipId}::uuid
     AND m.tenant_id = ${subject.tenantId}::uuid AND m.deleted_at IS NULL)`;

const tracked = (version: SQL) => ({ updatedBy: SYSTEM_USER_ID, version });

function outcome(
  erased: number,
  kept = 0,
  reason: ErasureKeepReason = 'SHARED',
  fileIds: string[] = [],
): ErasureOutcome {
  return { erased, kept, reason: kept > 0 ? reason : null, fileIds };
}

const documentTypes = (key: ErasureRowKey) =>
  USER_DOCUMENT_TYPE_VALUES.filter((type) => ERASURE_ROW_OF_DOCUMENT[type] === key);
const erasableIdentifiers = USER_IDENTIFIER_TYPE_VALUES.filter(
  (type) => ERASURE_ERASES_IDENTIFIER[type],
);

const photo: ErasureStep = {
  as: 'institute',
  async run(tx, subject) {
    const own = and(
      eq(tenantUserProfiles.tenantId, subject.tenantId),
      eq(tenantUserProfiles.userId, subject.userId),
      isNotNull(tenantUserProfiles.profileImageFileId),
    );
    const found = await tx
      .select({ fileId: tenantUserProfiles.profileImageFileId })
      .from(tenantUserProfiles) // allow-base-read: a deleted profile holds the same photo
      .where(own)
      .for('update');
    const cleared = await tx
      .update(tenantUserProfiles)
      .set({ profileImageFileId: null, ...tracked(sql`${tenantUserProfiles.version} + 1`) })
      .where(and(own, sql`NOT ${otherRoleHere(subject)}`))
      .returning({ id: tenantUserProfiles.id });
    return cleared.length === 0
      ? outcome(0, found.length)
      : outcome(
          cleared.length,
          0,
          'SHARED',
          found.flatMap((row) => (row.fileId ? [row.fileId] : [])),
        );
  },
};

const documents = (key: ErasureRowKey): ErasureStep => ({
  as: 'admin',
  async run(tx, { userId, ...rest }) {
    const own = and(
      eq(userDocuments.userId, userId),
      inArray(userDocuments.type, documentTypes(key)),
    );
    const found = await tx
      .select({ id: userDocuments.id })
      .from(userDocuments) // allow-base-read: a removed document is erased too
      .where(own)
      .for('update');
    const ids = found.map((row) => row.id);
    if (ids.length === 0) return outcome(0);
    const notShared = sql`NOT ${otherMembership({ userId, ...rest })}`;
    const pages = await tx
      .delete(userDocumentFiles)
      .where(
        and(
          inArray(userDocumentFiles.documentId, ids),
          eq(userDocumentFiles.userId, userId),
          notShared,
        ),
      )
      .returning({ fileId: userDocumentFiles.fileId });
    const removed = await tx
      .delete(userDocuments)
      .where(and(own, inArray(userDocuments.id, ids), notShared))
      .returning({ id: userDocuments.id });
    return outcome(
      removed.length,
      ids.length - removed.length,
      'SHARED',
      pages.map((page) => page.fileId),
    );
  },
});

/** Documents of the applications that led to this student; every type when none is named. */
const admissionDocuments = (types: readonly string[] | null): ErasureStep => ({
  as: 'admin',
  async run(tx, { tenantId, studentProfileId }) {
    const found = await tx
      .select({ id: applicationDocuments.id })
      .from(applicationDocuments) // allow-base-read: a removed document is erased too
      .innerJoin(
        admissionApplications, // allow-base-read: so is one of a deleted application
        and(
          eq(admissionApplications.id, applicationDocuments.applicationId),
          eq(admissionApplications.tenantId, applicationDocuments.tenantId),
        ),
      )
      .where(
        and(
          eq(applicationDocuments.tenantId, tenantId),
          eq(admissionApplications.studentProfileId, studentProfileId),
          types ? inArray(applicationDocuments.type, [...types]) : undefined,
        ),
      );
    const ids = found.map((row) => row.id);
    if (ids.length === 0) return outcome(0);
    const pages = await tx
      .delete(applicationDocumentFiles)
      .where(
        and(
          eq(applicationDocumentFiles.tenantId, tenantId),
          inArray(applicationDocumentFiles.documentId, ids),
        ),
      )
      .returning({ fileId: applicationDocumentFiles.fileId });
    const removed = await tx
      .delete(applicationDocuments)
      .where(
        and(eq(applicationDocuments.tenantId, tenantId), inArray(applicationDocuments.id, ids)),
      )
      .returning({ id: applicationDocuments.id });
    return outcome(
      removed.length,
      0,
      'SHARED',
      pages.map((page) => page.fileId),
    );
  },
});

const identityNumbers: ErasureStep = {
  as: 'admin',
  async run(tx, subject) {
    const own = and(
      eq(userIdentifiers.tenantId, subject.tenantId),
      eq(userIdentifiers.userId, subject.userId),
      inArray(userIdentifiers.type, erasableIdentifiers),
    );
    const removed = await tx
      .delete(userIdentifiers)
      .where(and(own, sql`NOT ${otherRoleHere(subject)}`))
      .returning({ id: userIdentifiers.id });
    const [left] = await tx
      .select({ n: count() })
      .from(userIdentifiers) // allow-base-read: a removed number is erased too
      .where(own);
    return outcome(removed.length, left?.n ?? 0);
  },
};

const medicalNotes: ErasureStep = {
  as: 'institute',
  async run(tx, { tenantId, studentProfileId }) {
    const rows = await tx
      .update(studentProfiles)
      .set({ medicalInfo: null, ...tracked(sql`${studentProfiles.version} + 1`) })
      .where(
        and(
          eq(studentProfiles.tenantId, tenantId),
          eq(studentProfiles.id, studentProfileId),
          isNotNull(studentProfiles.medicalInfo),
        ),
      )
      .returning({ id: studentProfiles.id });
    return outcome(rows.length);
  },
};

const bloodGroupAndMotherTongue: ErasureStep = {
  as: 'institute',
  async run(tx, subject) {
    const own = and(
      eq(tenantUserProfiles.tenantId, subject.tenantId),
      eq(tenantUserProfiles.userId, subject.userId),
      or(isNotNull(tenantUserProfiles.bloodGroup), isNotNull(tenantUserProfiles.motherTongue)),
    );
    const rows = await tx
      .update(tenantUserProfiles)
      .set({
        bloodGroup: null,
        motherTongue: null,
        ...tracked(sql`${tenantUserProfiles.version} + 1`),
      })
      .where(and(own, sql`NOT ${otherRoleHere(subject)}`))
      .returning({ id: tenantUserProfiles.id });
    const [left] = await tx
      .select({ n: count() })
      .from(tenantUserProfiles) // allow-base-read: a deleted profile holds the same data
      .where(own);
    return outcome(rows.length, left?.n ?? 0);
  },
};

const addresses: ErasureStep = {
  as: 'admin',
  async run(tx, subject) {
    const own = eq(userAddresses.userId, subject.userId);
    const removed = await tx
      .delete(userAddresses)
      .where(and(own, sql`NOT ${otherMembership(subject)}`))
      .returning({ id: userAddresses.id });
    const [left] = await tx
      .select({ n: count() })
      .from(userAddresses) // allow-base-read: a removed address is erased too
      .where(own);
    return outcome(removed.length, left?.n ?? 0);
  },
};

const leaveReasons: ErasureStep = {
  as: 'institute',
  async run(tx, { tenantId, membershipId }) {
    const rows = await tx
      .update(leaves)
      .set({ reason: ERASED_TEXT, ...tracked(sql`${leaves.version} + 1`) })
      .where(
        and(
          eq(leaves.tenantId, tenantId),
          eq(leaves.userId, membershipId),
          ne(leaves.reason, ERASED_TEXT),
        ),
      )
      .returning({ id: leaves.id });
    return outcome(rows.length);
  },
};

const leaveAttachments: ErasureStep = {
  as: 'admin',
  async run(tx, { tenantId, membershipId }) {
    const own = tx
      .select({ id: leaves.id })
      .from(leaves) // allow-base-read: a deleted leave keeps its attachments
      .where(and(eq(leaves.tenantId, tenantId), eq(leaves.userId, membershipId)));
    const removed = await tx
      .delete(leaveFiles)
      .where(and(eq(leaveFiles.tenantId, tenantId), inArray(leaveFiles.leaveId, own)))
      .returning({ fileId: leaveFiles.fileId });
    return outcome(
      removed.length,
      0,
      'SHARED',
      removed.map((row) => row.fileId),
    );
  },
};

const ERASED_NOTICE = { en: ERASED_TEXT, hi: ERASED_TEXT };

/** Overwritten, not deleted: deleting one would remove its lines of the delivery log with it. */
const studentNotifications: ErasureStep = {
  as: 'admin',
  async run(tx, subject) {
    const { tenantId, userId, membershipId } = subject;
    const rows = await tx
      .update(notifications)
      .set({
        title: ERASED_NOTICE,
        body: ERASED_NOTICE,
        data: null,
        deletedAt: sql`COALESCE(${notifications.deletedAt}, now())`,
        deletedBy: sql`COALESCE(${notifications.deletedBy}, ${SYSTEM_USER_ID}::uuid)`,
        ...tracked(sql`${notifications.version} + 1`),
      })
      .where(
        and(
          eq(notifications.scope, 'institute'),
          eq(notifications.tenantId, tenantId),
          eq(notifications.recipientUserId, userId),
          // Without a membership it is shown in every role the person holds here.
          or(
            eq(notifications.recipientMembershipId, membershipId),
            and(isNull(notifications.recipientMembershipId), sql`NOT ${otherRoleHere(subject)}`),
          ),
          sql`(${notifications.body} <> ${JSON.stringify(ERASED_NOTICE)}::jsonb OR ${notifications.title} <> ${JSON.stringify(ERASED_NOTICE)}::jsonb OR ${notifications.data} IS NOT NULL)`,
        ),
      )
      .returning({ id: notifications.id });
    return outcome(rows.length);
  },
};

const admission: ErasureStep = {
  as: 'institute',
  async run(tx, { tenantId, studentProfileId }) {
    const now = new Date();
    const linked = await tx
      .select({ id: admissionApplications.id, enquiryId: admissionApplications.enquiryId })
      .from(admissionApplications) // allow-base-read: a deleted application holds the same data
      .where(
        and(
          eq(admissionApplications.tenantId, tenantId),
          eq(admissionApplications.studentProfileId, studentProfileId),
        ),
      );
    if (linked.length === 0) return outcome(0);
    const applicationIds = linked.map((row) => row.id);
    const enquiryIds = linked.flatMap((row) => (row.enquiryId ? [row.enquiryId] : []));
    const emptied = await tx
      .update(admissionApplications)
      .set({
        ...ERASED_APPLICATION,
        personalDataErasedAt: now,
        ...tracked(sql`${admissionApplications.version} + 1`),
      })
      .where(
        and(
          eq(admissionApplications.tenantId, tenantId),
          eq(admissionApplications.studentProfileId, studentProfileId),
          inArray(admissionApplications.id, applicationIds),
          sql`(${admissionApplications.formData} <> '{}'::jsonb OR ${admissionApplications.rejectionReason} IS NOT NULL)`,
        ),
      )
      .returning({ id: admissionApplications.id });
    const own = and(
      eq(enquiries.tenantId, tenantId),
      or(
        inArray(enquiries.convertedToApplicationId, applicationIds),
        enquiryIds.length > 0 ? inArray(enquiries.id, enquiryIds) : undefined,
      ),
      enquiryHoldsPersonalData,
    );
    const overwritten = await tx
      .update(enquiries)
      .set({
        ...ERASED_ENQUIRY,
        personalDataErasedAt: now,
        ...tracked(sql`${enquiries.version} + 1`),
      })
      .where(
        and(
          own,
          // Another application of the enquiry that is open, or led to another student, needs it.
          sql`NOT EXISTS (
            SELECT 1 FROM admission_applications a
             WHERE a.tenant_id = enquiries.tenant_id
               AND (a.enquiry_id = enquiries.id OR a.id = enquiries.converted_to_application_id)
               AND a.student_profile_id IS DISTINCT FROM ${studentProfileId}::uuid
               AND (a.student_profile_id IS NOT NULL
                    OR a.status::text NOT IN ${[...RETENTION_APPLICATION_STATUSES]})
          )`,
        ),
      )
      .returning({ id: enquiries.id });
    const [left] = await tx
      .select({ n: count() })
      .from(enquiries) // allow-base-read: a deleted enquiry holds the same data
      .where(own);
    return outcome(emptied.length + overwritten.length, left?.n ?? 0);
  },
};

const LEFT_STATUSES = Object.entries(ERASURE_STATE_OF_STATUS).flatMap(([status, state]) =>
  state === 'LEFT' ? [status] : [],
);

/** A guardian's details stay while another child of theirs studies at the institute. */
const guardianDetails: ErasureStep = {
  as: 'institute',
  async run(tx, { tenantId, studentProfileId }) {
    const own = and(
      eq(guardianProfiles.tenantId, tenantId),
      sql`guardian_profiles.id IN (
        SELECT l.guardian_profile_id FROM student_guardian_links l
         WHERE l.student_profile_id = ${studentProfileId}::uuid AND l.deleted_at IS NULL)`,
      sql`num_nonnulls(${guardianProfiles.occupation}, ${guardianProfiles.organization}, ${guardianProfiles.designation}, ${guardianProfiles.annualIncome}, ${guardianProfiles.educationLevel}) > 0`,
    );
    const rows = await tx
      .update(guardianProfiles)
      .set({
        occupation: null,
        organization: null,
        designation: null,
        annualIncome: null,
        educationLevel: null,
        ...tracked(sql`${guardianProfiles.version} + 1`),
      })
      .where(
        and(
          own,
          sql`NOT EXISTS (
            SELECT 1 FROM student_guardian_links l
              JOIN student_profiles s ON s.id = l.student_profile_id AND s.tenant_id = l.tenant_id
             WHERE l.guardian_profile_id = guardian_profiles.id
               AND l.student_profile_id <> ${studentProfileId}::uuid
               AND l.deleted_at IS NULL AND s.deleted_at IS NULL
               AND s.academic_status::text NOT IN ${LEFT_STATUSES}
          )`,
        ),
      )
      .returning({ id: guardianProfiles.id });
    const [left] = await tx
      .select({ n: count() })
      .from(guardianProfiles) // allow-base-read: counted as the update found them
      .where(own);
    return outcome(rows.length, left?.n ?? 0, 'OTHER_CHILD');
  },
};

/** Every row an institute can choose has its eraser; a missing one does not compile. */
export const ERASERS: { readonly [K in ErasureRowKey]: readonly ErasureStep[] } = {
  PHOTO: [photo, documents('PHOTO'), admissionDocuments(documentTypes('PHOTO'))],
  AADHAAR_CARD_SCAN: [
    documents('AADHAAR_CARD_SCAN'),
    admissionDocuments(documentTypes('AADHAAR_CARD_SCAN')),
  ],
  OPTIONAL_IDENTITY_NUMBERS: [identityNumbers],
  MEDICAL_NOTES: [medicalNotes],
  BLOOD_GROUP_MOTHER_TONGUE: [bloodGroupAndMotherTongue],
  OTHER_DOCUMENTS: [documents('OTHER_DOCUMENTS')],
  ADDRESSES: [addresses],
  LEAVE_REASONS: [leaveReasons, leaveAttachments],
  NOTIFICATIONS: [studentNotifications],
  ENQUIRY_AND_APPLICATION: [admission, admissionDocuments(null)],
  GUARDIAN_DETAILS: [guardianDetails],
};
