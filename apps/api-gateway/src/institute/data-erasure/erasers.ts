import {
  type DataErasureChannel,
  ERASED_TEXT,
  ERASURE_ERASES_IDENTIFIER,
  ERASURE_ROW_KEYS,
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
  membershipsLive,
  notifications,
  SYSTEM_USER_ID,
  studentProfiles,
  tenantUserProfiles,
  userAddresses,
  userDocumentFiles,
  userDocuments,
  userIdentifiers,
} from '@roviq/database';
import {
  and,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { ERASED_APPLICATION, ERASED_ENQUIRY, enquiryHoldsPersonalData } from './retention-rows';

/**
 * Whose data is erased. Read from the request's own student row under the institute's context;
 * the two flags are read once, with the person locked, so every statement of a step agrees.
 */
export interface ErasureSubject {
  tenantId: string;
  studentProfileId: string;
  userId: string;
  membershipId: string;
  /** The guardian the request came from. */
  guardianProfileId: string | null;
  /** The person holds another role in the institute (a former student who teaches here). */
  sharedHere: boolean;
  /** The person holds another membership in any institute. Known to an `admin` step only. */
  sharedAnywhere: boolean;
}

/** What a step would do, for the preview: the same conditions as its run. */
export interface ErasureTally {
  erased: number;
  kept: number;
  reason: ErasureKeepReason | null;
}

/** What one step did. `fileIds` have lost their last reference here and are purged afterwards. */
export interface ErasureOutcome extends ErasureTally {
  fileIds: string[];
}

/**
 * One transaction. `institute` runs as the institute under row security. `admin` is for what the
 * institute role cannot do: every statement is bounded by the institute, or by the student's user
 * for tables that belong to a person.
 */
export interface ErasureStep {
  as: 'institute' | 'admin';
  /** Its rows belong to the person, not to the institute: whoever put them there. */
  personal?: true;
  /** What it erases depends on who asked. */
  perRequest?: true;
  count(tx: DrizzleDB, subject: ErasureSubject): Promise<ErasureTally>;
  run(tx: DrizzleDB, subject: ErasureSubject): Promise<ErasureOutcome>;
}

const tracked = (version: SQL) => ({ updatedBy: SYSTEM_USER_ID, version });

function tally(erased: number, kept = 0, reason: ErasureKeepReason = 'SHARED'): ErasureTally {
  return { erased, kept, reason: kept > 0 ? reason : null };
}
/** All of it or none: rows the person's other records share are kept together. */
const allOrKept = (n: number, shared: boolean) => (shared ? tally(0, n) : tally(n));

async function rows(tx: DrizzleDB, table: PgTable, where: SQL | undefined): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(table).where(where);
  return row?.n ?? 0;
}

/** Documents of a row, students' and applications'. A type no enum knows is an other document. */
const documentTypes = (key: ErasureRowKey) =>
  USER_DOCUMENT_TYPE_VALUES.filter((type) => ERASURE_ROW_OF_DOCUMENT[type] === key);
const notOtherDocuments = USER_DOCUMENT_TYPE_VALUES.filter(
  (type) => ERASURE_ROW_OF_DOCUMENT[type] !== 'OTHER_DOCUMENTS',
);
const erasableIdentifiers = USER_IDENTIFIER_TYPE_VALUES.filter(
  (type) => ERASURE_ERASES_IDENTIFIER[type],
);

const photoOf = (subject: ErasureSubject) =>
  and(
    eq(tenantUserProfiles.tenantId, subject.tenantId),
    eq(tenantUserProfiles.userId, subject.userId),
    isNotNull(tenantUserProfiles.profileImageFileId),
  );
const photo: ErasureStep = {
  as: 'institute',
  count: async (tx, subject) =>
    allOrKept(await rows(tx, tenantUserProfiles, photoOf(subject)), subject.sharedHere),
  async run(tx, subject) {
    const found = await tx
      .select({ fileId: tenantUserProfiles.profileImageFileId })
      .from(tenantUserProfiles) // allow-base-read: a deleted profile holds the same photo
      .where(photoOf(subject))
      .for('update');
    if (subject.sharedHere) return { ...tally(0, found.length), fileIds: [] };
    const cleared = await tx
      .update(tenantUserProfiles)
      .set({ profileImageFileId: null, ...tracked(sql`${tenantUserProfiles.version} + 1`) })
      .where(photoOf(subject))
      .returning({ id: tenantUserProfiles.id });
    return {
      ...tally(cleared.length),
      fileIds: found.flatMap((row) => (row.fileId ? [row.fileId] : [])),
    };
  },
};

const documents = (key: ErasureRowKey): ErasureStep => {
  const own = ({ tenantId, userId }: ErasureSubject) =>
    and(
      eq(userDocuments.tenantId, tenantId),
      eq(userDocuments.userId, userId),
      inArray(userDocuments.type, documentTypes(key)),
    );
  return {
    as: 'admin',
    personal: true,
    count: async (tx, subject) =>
      allOrKept(await rows(tx, userDocuments, own(subject)), subject.sharedHere),
    async run(tx, subject) {
      const found = await tx
        .select({ id: userDocuments.id })
        .from(userDocuments) // allow-base-read: a removed document is erased too
        .where(own(subject))
        .for('update');
      const ids = found.map((row) => row.id);
      if (ids.length === 0 || subject.sharedHere) return { ...tally(0, ids.length), fileIds: [] };
      const pages = await tx
        .delete(userDocumentFiles)
        .where(
          and(
            eq(userDocumentFiles.tenantId, subject.tenantId),
            inArray(userDocumentFiles.documentId, ids),
          ),
        )
        .returning({ fileId: userDocumentFiles.fileId });
      const removed = await tx
        .delete(userDocuments)
        .where(and(own(subject), inArray(userDocuments.id, ids)))
        .returning({ id: userDocuments.id });
      return { ...tally(removed.length), fileIds: pages.map((page) => page.fileId) };
    },
  };
};

/**
 * Documents of the applications that led to this student, by the same types as the student's own:
 * admission copies none of them, so a kept type may be the only copy there is.
 */
const admissionDocuments = (key: ErasureRowKey): ErasureStep => {
  const own = (tx: DrizzleDB, { tenantId, studentProfileId }: ErasureSubject) =>
    and(
      eq(applicationDocuments.tenantId, tenantId),
      inArray(
        applicationDocuments.applicationId,
        tx
          .select({ id: admissionApplications.id })
          .from(admissionApplications) // allow-base-read: a deleted application keeps its documents
          .where(
            and(
              eq(admissionApplications.tenantId, tenantId),
              eq(admissionApplications.studentProfileId, studentProfileId),
            ),
          ),
      ),
      key === 'OTHER_DOCUMENTS'
        ? notInArray(applicationDocuments.type, notOtherDocuments)
        : inArray(applicationDocuments.type, documentTypes(key)),
    );
  return {
    as: 'admin',
    count: async (tx, subject) => tally(await rows(tx, applicationDocuments, own(tx, subject))),
    async run(tx, subject) {
      const found = await tx
        .select({ id: applicationDocuments.id })
        .from(applicationDocuments) // allow-base-read: a removed document is erased too
        .where(own(tx, subject))
        .for('update');
      const ids = found.map((row) => row.id);
      if (ids.length === 0) return { ...tally(0), fileIds: [] };
      const pages = await tx
        .delete(applicationDocumentFiles)
        .where(
          and(
            eq(applicationDocumentFiles.tenantId, subject.tenantId),
            inArray(applicationDocumentFiles.documentId, ids),
          ),
        )
        .returning({ fileId: applicationDocumentFiles.fileId });
      const removed = await tx
        .delete(applicationDocuments)
        .where(
          and(
            eq(applicationDocuments.tenantId, subject.tenantId),
            inArray(applicationDocuments.id, ids),
          ),
        )
        .returning({ id: applicationDocuments.id });
      return { ...tally(removed.length), fileIds: pages.map((page) => page.fileId) };
    },
  };
};

const numbersOf = (subject: ErasureSubject) =>
  and(
    eq(userIdentifiers.tenantId, subject.tenantId),
    eq(userIdentifiers.userId, subject.userId),
    inArray(userIdentifiers.type, erasableIdentifiers),
  );
const identityNumbers: ErasureStep = {
  as: 'admin',
  count: async (tx, subject) =>
    allOrKept(await rows(tx, userIdentifiers, numbersOf(subject)), subject.sharedHere),
  async run(tx, subject) {
    if (subject.sharedHere) return { ...(await identityNumbers.count(tx, subject)), fileIds: [] };
    const removed = await tx
      .delete(userIdentifiers)
      .where(numbersOf(subject))
      .returning({ id: userIdentifiers.id });
    return { ...tally(removed.length), fileIds: [] };
  },
};

const medicalOf = ({ tenantId, studentProfileId }: ErasureSubject) =>
  and(
    eq(studentProfiles.tenantId, tenantId),
    eq(studentProfiles.id, studentProfileId),
    isNotNull(studentProfiles.medicalInfo),
  );
const medicalNotes: ErasureStep = {
  as: 'institute',
  count: async (tx, subject) => tally(await rows(tx, studentProfiles, medicalOf(subject))),
  async run(tx, subject) {
    const done = await tx
      .update(studentProfiles)
      .set({ medicalInfo: null, ...tracked(sql`${studentProfiles.version} + 1`) })
      .where(medicalOf(subject))
      .returning({ id: studentProfiles.id });
    return { ...tally(done.length), fileIds: [] };
  },
};

const bloodOf = (subject: ErasureSubject) =>
  and(
    eq(tenantUserProfiles.tenantId, subject.tenantId),
    eq(tenantUserProfiles.userId, subject.userId),
    or(isNotNull(tenantUserProfiles.bloodGroup), isNotNull(tenantUserProfiles.motherTongue)),
  );
const bloodGroupAndMotherTongue: ErasureStep = {
  as: 'institute',
  count: async (tx, subject) =>
    allOrKept(await rows(tx, tenantUserProfiles, bloodOf(subject)), subject.sharedHere),
  async run(tx, subject) {
    if (subject.sharedHere) {
      return { ...(await bloodGroupAndMotherTongue.count(tx, subject)), fileIds: [] };
    }
    const done = await tx
      .update(tenantUserProfiles)
      .set({
        bloodGroup: null,
        motherTongue: null,
        ...tracked(sql`${tenantUserProfiles.version} + 1`),
      })
      .where(bloodOf(subject))
      .returning({ id: tenantUserProfiles.id });
    return { ...tally(done.length), fileIds: [] };
  },
};

const addressesOf = ({ tenantId, userId }: ErasureSubject) =>
  and(eq(userAddresses.tenantId, tenantId), eq(userAddresses.userId, userId));
const addresses: ErasureStep = {
  as: 'admin',
  personal: true,
  count: async (tx, subject) =>
    allOrKept(await rows(tx, userAddresses, addressesOf(subject)), subject.sharedHere),
  async run(tx, subject) {
    if (subject.sharedHere) return { ...(await addresses.count(tx, subject)), fileIds: [] };
    const removed = await tx
      .delete(userAddresses)
      .where(addressesOf(subject))
      .returning({ id: userAddresses.id });
    return { ...tally(removed.length), fileIds: [] };
  },
};

const reasonsOf = ({ tenantId, membershipId }: ErasureSubject) =>
  and(
    eq(leaves.tenantId, tenantId),
    eq(leaves.userId, membershipId),
    ne(leaves.reason, ERASED_TEXT),
  );
const leaveReasons: ErasureStep = {
  as: 'institute',
  count: async (tx, subject) => tally(await rows(tx, leaves, reasonsOf(subject))),
  async run(tx, subject) {
    const done = await tx
      .update(leaves)
      .set({ reason: ERASED_TEXT, ...tracked(sql`${leaves.version} + 1`) })
      .where(reasonsOf(subject))
      .returning({ id: leaves.id });
    return { ...tally(done.length), fileIds: [] };
  },
};

const attachmentsOf = (tx: DrizzleDB, { tenantId, membershipId }: ErasureSubject) =>
  and(
    eq(leaveFiles.tenantId, tenantId),
    inArray(
      leaveFiles.leaveId,
      tx
        .select({ id: leaves.id })
        .from(leaves) // allow-base-read: a deleted leave keeps its attachments
        .where(and(eq(leaves.tenantId, tenantId), eq(leaves.userId, membershipId))),
    ),
  );
const leaveAttachments: ErasureStep = {
  as: 'admin',
  count: async (tx, subject) => tally(await rows(tx, leaveFiles, attachmentsOf(tx, subject))),
  async run(tx, subject) {
    const removed = await tx
      .delete(leaveFiles)
      .where(attachmentsOf(tx, subject))
      .returning({ fileId: leaveFiles.fileId });
    return { ...tally(removed.length), fileIds: removed.map((row) => row.fileId) };
  },
};

const ERASED_NOTICE = { en: ERASED_TEXT, hi: ERASED_TEXT };
const noticesOf = ({ tenantId, userId, membershipId, sharedHere }: ErasureSubject) =>
  and(
    eq(notifications.scope, 'institute'),
    eq(notifications.tenantId, tenantId),
    eq(notifications.recipientUserId, userId),
    // Without a membership it is shown in every role the person holds here.
    sharedHere
      ? eq(notifications.recipientMembershipId, membershipId)
      : or(
          eq(notifications.recipientMembershipId, membershipId),
          isNull(notifications.recipientMembershipId),
        ),
    sql`(${notifications.body} <> ${JSON.stringify(ERASED_NOTICE)}::jsonb OR ${notifications.title} <> ${JSON.stringify(ERASED_NOTICE)}::jsonb OR ${notifications.data} IS NOT NULL)`,
  );
/** Overwritten, not deleted: deleting one would remove its lines of the delivery log with it. */
const studentNotifications: ErasureStep = {
  as: 'admin',
  count: async (tx, subject) => tally(await rows(tx, notifications, noticesOf(subject))),
  async run(tx, subject) {
    const done = await tx
      .update(notifications)
      .set({
        title: ERASED_NOTICE,
        body: ERASED_NOTICE,
        data: null,
        deletedAt: sql`COALESCE(${notifications.deletedAt}, now())`,
        deletedBy: sql`COALESCE(${notifications.deletedBy}, ${SYSTEM_USER_ID}::uuid)`,
        ...tracked(sql`${notifications.version} + 1`),
      })
      .where(noticesOf(subject))
      .returning({ id: notifications.id });
    return { ...tally(done.length), fileIds: [] };
  },
};

const applicationsOf = ({ tenantId, studentProfileId }: ErasureSubject) =>
  and(
    eq(admissionApplications.tenantId, tenantId),
    eq(admissionApplications.studentProfileId, studentProfileId),
    sql`(${admissionApplications.formData} <> '{}'::jsonb OR ${admissionApplications.rejectionReason} IS NOT NULL)`,
  );
/** Names are written out: drizzle drops them in a statement on one table. */
const enquiriesOf = ({ tenantId, studentProfileId }: ErasureSubject) =>
  and(
    eq(enquiries.tenantId, tenantId),
    sql`EXISTS (
      SELECT 1 FROM admission_applications a
       WHERE a.tenant_id = enquiries.tenant_id
         AND a.student_profile_id = ${studentProfileId}::uuid
         AND (a.enquiry_id = enquiries.id OR a.id = enquiries.converted_to_application_id))`,
    enquiryHoldsPersonalData,
  );
/** Another application of the enquiry that is open, or led to another student, needs it. */
const enquiryNeeded = ({ studentProfileId }: ErasureSubject) => sql`EXISTS (
  SELECT 1 FROM admission_applications a
   WHERE a.tenant_id = enquiries.tenant_id
     AND (a.enquiry_id = enquiries.id OR a.id = enquiries.converted_to_application_id)
     AND a.student_profile_id IS DISTINCT FROM ${studentProfileId}::uuid
     AND (a.student_profile_id IS NOT NULL
          OR a.status::text NOT IN ${[...RETENTION_APPLICATION_STATUSES]}))`;
const admission: ErasureStep = {
  as: 'institute',
  async count(tx, subject) {
    const applications = await rows(tx, admissionApplications, applicationsOf(subject));
    const free = await rows(
      tx,
      enquiries,
      and(enquiriesOf(subject), sql`NOT ${enquiryNeeded(subject)}`),
    );
    const needed = await rows(tx, enquiries, and(enquiriesOf(subject), enquiryNeeded(subject)));
    return tally(applications + free, needed);
  },
  async run(tx, subject) {
    const now = new Date();
    const emptied = await tx
      .update(admissionApplications)
      .set({
        ...ERASED_APPLICATION,
        personalDataErasedAt: now,
        ...tracked(sql`${admissionApplications.version} + 1`),
      })
      .where(applicationsOf(subject))
      .returning({ id: admissionApplications.id });
    const overwritten = await tx
      .update(enquiries)
      .set({
        ...ERASED_ENQUIRY,
        personalDataErasedAt: now,
        ...tracked(sql`${enquiries.version} + 1`),
      })
      .where(and(enquiriesOf(subject), sql`NOT ${enquiryNeeded(subject)}`))
      .returning({ id: enquiries.id });
    return {
      ...tally(
        emptied.length + overwritten.length,
        await rows(tx, enquiries, enquiriesOf(subject)),
      ),
      fileIds: [],
    };
  },
};

const LEFT_STATUSES = Object.entries(ERASURE_STATE_OF_STATUS).flatMap(([status, state]) =>
  state === 'LEFT' ? [status] : [],
);

/** Every guardian the student was ever linked to, also one whose link was removed. */
const guardiansOf = ({ tenantId, studentProfileId }: ErasureSubject) =>
  and(
    eq(guardianProfiles.tenantId, tenantId),
    sql`guardian_profiles.id IN (
      SELECT l.guardian_profile_id FROM student_guardian_links l
       WHERE l.student_profile_id = ${studentProfileId}::uuid AND l.tenant_id = ${tenantId}::uuid)`,
    sql`num_nonnulls(${guardianProfiles.occupation}, ${guardianProfiles.organization}, ${guardianProfiles.designation}, ${guardianProfiles.annualIncome}, ${guardianProfiles.educationLevel}) > 0`,
  );
/** The request is about the details of whoever made it; nobody else's are touched. */
const askingGuardian = ({ guardianProfileId }: ErasureSubject) =>
  guardianProfileId ? eq(guardianProfiles.id, guardianProfileId) : sql`false`;
/** Their details stay while another child of theirs studies here. */
const otherChildHere = ({ studentProfileId }: ErasureSubject) => sql`EXISTS (
  SELECT 1 FROM student_guardian_links l
    JOIN student_profiles s ON s.id = l.student_profile_id AND s.tenant_id = l.tenant_id
   WHERE l.guardian_profile_id = guardian_profiles.id
     AND l.student_profile_id <> ${studentProfileId}::uuid
     AND l.deleted_at IS NULL AND s.deleted_at IS NULL
     AND s.academic_status::text NOT IN ${LEFT_STATUSES})`;
/** The guardian who asked comes first: their other child is the reason whoever else is kept. */
async function guardiansKept(
  tx: DrizzleDB,
  subject: ErasureSubject,
): Promise<{ kept: number; reason: ErasureKeepReason }> {
  const mine = await rows(
    tx,
    guardianProfiles,
    and(guardiansOf(subject), askingGuardian(subject), otherChildHere(subject)),
  );
  const others = await rows(
    tx,
    guardianProfiles,
    and(guardiansOf(subject), sql`NOT ${askingGuardian(subject)}`),
  );
  return { kept: mine + others, reason: mine > 0 ? 'OTHER_CHILD' : 'OTHER_GUARDIAN' };
}
const guardianDetails: ErasureStep = {
  as: 'institute',
  perRequest: true,
  async count(tx, subject) {
    const goes = and(
      guardiansOf(subject),
      askingGuardian(subject),
      sql`NOT ${otherChildHere(subject)}`,
    );
    const { kept, reason } = await guardiansKept(tx, subject);
    return tally(await rows(tx, guardianProfiles, goes), kept, reason);
  },
  async run(tx, subject) {
    const done = await tx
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
        and(guardiansOf(subject), askingGuardian(subject), sql`NOT ${otherChildHere(subject)}`),
      )
      .returning({ id: guardianProfiles.id });
    const { kept, reason } = await guardiansKept(tx, subject);
    return { ...tally(done.length, kept, reason), fileIds: [] };
  },
};

/**
 * The guardian a request came from: the one named on a written request, or the profile of the
 * member who asked in the portal. Null for a written request that names nobody.
 */
export async function guardianWhoAsked(
  tx: DrizzleDB,
  request: {
    tenantId: string;
    channel: DataErasureChannel;
    guardianProfileId: string | null;
    requestedByMembershipId: string;
  },
): Promise<string | null> {
  if (request.channel === 'WRITTEN') return request.guardianProfileId;
  const [guardian] = await tx
    .select({ id: guardianProfiles.id })
    .from(guardianProfiles) // allow-base-read: a guardian deleted since still asked
    .where(
      and(
        eq(guardianProfiles.tenantId, request.tenantId),
        eq(guardianProfiles.membershipId, request.requestedByMembershipId),
      ),
    );
  return guardian?.id ?? null;
}

/**
 * Whether the person's other memberships need their rows: another role in the institute, or a
 * membership anywhere (an institute's transaction sees its own ones only). An ended one does not count.
 */
export async function sharedWith(
  tx: DrizzleDB,
  person: { tenantId: string; userId: string; membershipId: string },
): Promise<Pick<ErasureSubject, 'sharedHere' | 'sharedAnywhere'>> {
  const others = await tx
    .select({ tenantId: membershipsLive.tenantId })
    .from(membershipsLive)
    .where(
      and(eq(membershipsLive.userId, person.userId), ne(membershipsLive.id, person.membershipId)),
    );
  return {
    sharedHere: others.some((other) => other.tenantId === person.tenantId),
    sharedAnywhere: others.length > 0,
  };
}

/** Every row an institute can choose has its eraser; a missing one does not compile. */
export const ERASERS: { readonly [K in ErasureRowKey]: readonly ErasureStep[] } = {
  PHOTO: [photo, documents('PHOTO'), admissionDocuments('PHOTO')],
  AADHAAR_CARD_SCAN: [documents('AADHAAR_CARD_SCAN'), admissionDocuments('AADHAAR_CARD_SCAN')],
  OPTIONAL_IDENTITY_NUMBERS: [identityNumbers],
  MEDICAL_NOTES: [medicalNotes],
  BLOOD_GROUP_MOTHER_TONGUE: [bloodGroupAndMotherTongue],
  OTHER_DOCUMENTS: [documents('OTHER_DOCUMENTS'), admissionDocuments('OTHER_DOCUMENTS')],
  ADDRESSES: [addresses],
  LEAVE_REASONS: [leaveReasons, leaveAttachments],
  NOTIFICATIONS: [studentNotifications],
  ENQUIRY_AND_APPLICATION: [admission],
  GUARDIAN_DETAILS: [guardianDetails],
};

/**
 * Rows counted only for who decides: they hold records of the person, whose other records need
 * some of them, or depend on who asked.
 */
export const UNCOUNTED_ROWS: ReadonlySet<ErasureRowKey> = new Set(
  ERASURE_ROW_KEYS.filter((key) => ERASERS[key].some((step) => step.personal || step.perRequest)),
);
