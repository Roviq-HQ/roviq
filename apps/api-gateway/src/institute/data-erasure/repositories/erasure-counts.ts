import {
  ERASED_TEXT,
  ERASURE_ERASES_IDENTIFIER,
  ERASURE_ROW_OF_DOCUMENT,
  type ErasureRowKey,
  USER_DOCUMENT_TYPE_VALUES,
  USER_IDENTIFIER_TYPE_VALUES,
} from '@roviq/common-types';
import {
  admissionApplicationsLive,
  applicationDocumentsLive,
  type DrizzleDB,
  enquiriesLive,
  guardianProfilesLive,
  leavesLive,
  notificationsLive,
  studentGuardianLinksLive,
  studentProfilesLive,
  tenantUserProfilesLive,
  userAddressesLive,
  userDocumentsLive,
  userIdentifiersLive,
} from '@roviq/database';
import { and, count, eq, inArray, isNotNull, ne, or, type SQL, sql } from 'drizzle-orm';
import type { ErasureSubject } from '../erasers';

const documentsOf = (key: ErasureRowKey) =>
  USER_DOCUMENT_TYPE_VALUES.filter((type) => ERASURE_ROW_OF_DOCUMENT[type] === key);

/**
 * How many records of each row the institute holds for the student now, for the preview. Runs as
 * the institute: what it cannot read is not counted. The run decides again what is shared.
 */
export async function countErasable(
  tx: DrizzleDB,
  { tenantId, studentProfileId, userId, membershipId }: ErasureSubject,
): Promise<Record<ErasureRowKey, number>> {
  const n = async (query: Promise<{ n: number }[]>) => (await query)[0]?.n ?? 0;
  const profile = (where: SQL | undefined) =>
    n(
      tx
        .select({ n: count() })
        .from(tenantUserProfilesLive)
        .where(
          and(
            eq(tenantUserProfilesLive.tenantId, tenantId),
            eq(tenantUserProfilesLive.userId, userId),
            where,
          ),
        ),
    );
  const documents = (key: ErasureRowKey) =>
    n(
      tx
        .select({ n: count() })
        .from(userDocumentsLive)
        .where(
          and(
            eq(userDocumentsLive.userId, userId),
            inArray(userDocumentsLive.type, documentsOf(key)),
          ),
        ),
    );
  const ownApplication = and(
    eq(admissionApplicationsLive.tenantId, tenantId),
    eq(admissionApplicationsLive.studentProfileId, studentProfileId),
  );
  const admissionDocuments = (types: readonly string[]) =>
    n(
      tx
        .select({ n: count() })
        .from(applicationDocumentsLive)
        .innerJoin(
          admissionApplicationsLive,
          eq(admissionApplicationsLive.id, applicationDocumentsLive.applicationId),
        )
        .where(and(ownApplication, inArray(applicationDocumentsLive.type, [...types]))),
    );

  // One after the other: all run on the transaction's single connection.
  const photos =
    (await profile(isNotNull(tenantUserProfilesLive.profileImageFileId))) +
    (await documents('PHOTO')) +
    (await admissionDocuments(documentsOf('PHOTO')));
  const aadhaarScans =
    (await documents('AADHAAR_CARD_SCAN')) +
    (await admissionDocuments(documentsOf('AADHAAR_CARD_SCAN')));
  const numbers = await n(
    tx
      .select({ n: count() })
      .from(userIdentifiersLive)
      .where(
        and(
          eq(userIdentifiersLive.tenantId, tenantId),
          eq(userIdentifiersLive.userId, userId),
          inArray(
            userIdentifiersLive.type,
            USER_IDENTIFIER_TYPE_VALUES.filter((type) => ERASURE_ERASES_IDENTIFIER[type]),
          ),
        ),
      ),
  );
  const medical = await n(
    tx
      .select({ n: count() })
      .from(studentProfilesLive)
      .where(
        and(
          eq(studentProfilesLive.tenantId, tenantId),
          eq(studentProfilesLive.id, studentProfileId),
          isNotNull(studentProfilesLive.medicalInfo),
        ),
      ),
  );
  const blood = await profile(
    or(
      isNotNull(tenantUserProfilesLive.bloodGroup),
      isNotNull(tenantUserProfilesLive.motherTongue),
    ),
  );
  const otherDocuments = await documents('OTHER_DOCUMENTS');
  const addresses = await n(
    tx.select({ n: count() }).from(userAddressesLive).where(eq(userAddressesLive.userId, userId)),
  );
  const leaves = await n(
    tx
      .select({ n: count() })
      .from(leavesLive)
      .where(
        and(
          eq(leavesLive.tenantId, tenantId),
          eq(leavesLive.userId, membershipId),
          ne(leavesLive.reason, ERASED_TEXT),
        ),
      ),
  );
  const notices = await n(
    tx
      .select({ n: count() })
      .from(notificationsLive)
      .where(
        and(
          eq(notificationsLive.tenantId, tenantId),
          eq(notificationsLive.recipientUserId, userId),
          sql`(${notificationsLive.recipientMembershipId} IS NULL OR ${notificationsLive.recipientMembershipId} = ${membershipId}::uuid)`,
        ),
      ),
  );
  const applications = await n(
    tx.select({ n: count() }).from(admissionApplicationsLive).where(ownApplication),
  );
  const enquiries = await n(
    tx
      .select({ n: sql<number>`count(DISTINCT ${enquiriesLive.id})::int` })
      .from(enquiriesLive)
      .innerJoin(
        admissionApplicationsLive,
        or(
          eq(admissionApplicationsLive.enquiryId, enquiriesLive.id),
          eq(admissionApplicationsLive.id, enquiriesLive.convertedToApplicationId),
        ),
      )
      .where(and(ownApplication, eq(enquiriesLive.tenantId, tenantId))),
  );
  const guardians = await n(
    tx
      .select({ n: count() })
      .from(guardianProfilesLive)
      .innerJoin(
        studentGuardianLinksLive,
        eq(studentGuardianLinksLive.guardianProfileId, guardianProfilesLive.id),
      )
      .where(
        and(
          eq(studentGuardianLinksLive.tenantId, tenantId),
          eq(studentGuardianLinksLive.studentProfileId, studentProfileId),
          sql`num_nonnulls(${guardianProfilesLive.occupation}, ${guardianProfilesLive.organization}, ${guardianProfilesLive.designation}, ${guardianProfilesLive.annualIncome}, ${guardianProfilesLive.educationLevel}) > 0`,
        ),
      ),
  );
  return {
    PHOTO: photos,
    AADHAAR_CARD_SCAN: aadhaarScans,
    OPTIONAL_IDENTITY_NUMBERS: numbers,
    MEDICAL_NOTES: medical,
    BLOOD_GROUP_MOTHER_TONGUE: blood,
    OTHER_DOCUMENTS: otherDocuments,
    ADDRESSES: addresses,
    LEAVE_REASONS: leaves,
    NOTIFICATIONS: notices,
    ENQUIRY_AND_APPLICATION: applications + enquiries,
    GUARDIAN_DETAILS: guardians,
  };
}
