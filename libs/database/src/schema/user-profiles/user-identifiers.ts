import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  pgTable,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from '../auth/users.ts';
import { tenantColumns } from '../common/columns.ts';
import { userIdentifierType } from '../common/enums.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { institutes } from '../tenant/institutes.ts';

/**
 * Drizzle custom type for BYTEA columns storing AES-256-GCM encrypted data.
 * Maps JS `Buffer` ↔ PostgreSQL `bytea`.
 */
export const encryptedBytea = customType<{
  data: Buffer;
  driverData: Buffer;
}>({
  dataType() {
    return 'bytea';
  },
  fromDriver(value: Buffer): Buffer {
    return Buffer.isBuffer(value) ? value : Buffer.from(value);
  },
  toDriver(value: Buffer): Buffer {
    return Buffer.isBuffer(value) ? value : Buffer.from(value);
  },
});

/**
 * Identity numbers an institute records about a person (Aadhaar, PAN, board numbers). Each
 * institute holds its own rows; another institute of the same person cannot read them.
 *
 * Aadhaar and PAN are stored encrypted (AES-256-GCM, `IDENTITY_ENCRYPTION_KEY`) with a mask for
 * display; the other types are stored readable in `value_plain`. A removed row records who removed
 * what and when, without the number. The CHECKs hold both rules.
 */
export const userIdentifiers = pgTable(
  'user_identifiers',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    /**
     * Identifier type — determines encryption path and validation rules.
     *
     * Encrypted types (value_encrypted + value_hash + value_masked):
     * - `aadhaar`: 12-digit UIDAI number (Verhoeff checksum validated)
     * - `pan`: 10-char alphanumeric PAN card number
     *
     * Plain types (value_plain):
     * - `passport`: passport number
     * - `voter_id`: voter ID (EPIC number)
     * - `apaar`: 12-digit Automated Permanent Academic Account Registry ID
     * - `pen`: Permanent Education Number
     * - `cbse_registration`: CBSE board registration number (Class 9/11)
     * - `bseh_enrollment`: Board of School Education Haryana enrollment number
     * - `shala_darpan_id`: Rajasthan NIC Shala Darpan student/teacher ID
     * - `parivar_pehchan_patra`: 8-digit Haryana family ID
     * - `jan_aadhaar`: Rajasthan family ID
     * - `migration_certificate`: board-issued migration certificate number
     */
    type: userIdentifierType('type').notNull(),

    /**
     * AES-256-GCM encrypted value — for Aadhaar, PAN (DPDP Act compliance). Bound to this row's
     * institute, person and type (`IdentityBinding`). The institute role writes it and cannot read
     * it: a query of that role names its columns without this one.
     */
    valueEncrypted: encryptedBytea('value_encrypted'),
    /** Version of the key that sealed `value_encrypted`; NULL without one. */
    keyVersion: smallint('key_version'),
    /**
     * Keyed fingerprint of an encrypted value (`IdentityCryptoService.fingerprint`, 64 hex
     * characters), for finding the same number again inside the institute. Never a plain hash:
     * a 12-digit number can be recovered from one by trying every number.
     */
    valueHash: varchar('value_hash', { length: 64 }),
    /** Unencrypted value — for non-sensitive identifiers (APAAR, PEN, registration numbers) */
    valuePlain: varchar('value_plain', { length: 50 }),
    /** Masked display value — e.g., "XXXX-XXXX-4532" for Aadhaar, shown in UI/exports */
    valueMasked: varchar('value_masked', { length: 20 }),

    issuingAuthority: varchar('issuing_authority', { length: 100 }),
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    /** Whether this identifier has been verified (OTP, DigiLocker, manual check) */
    isVerified: boolean('is_verified').default(false).notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by').references(() => users.id),

    ...tenantColumns,
  },
  (table) => [
    /**
     * A live row has the encrypted path (value_encrypted + value_hash + value_masked) or the plain
     * path (value_plain) — never both empty. A removed row has no value.
     */
    check(
      'chk_identifier_value',
      sql`CASE WHEN ${table.deletedAt} IS NULL THEN (
        ${table.valueEncrypted} IS NOT NULL
        AND ${table.valueHash} IS NOT NULL
        AND ${table.valueMasked} IS NOT NULL
      ) OR ${table.valuePlain} IS NOT NULL
      ELSE ${table.valueEncrypted} IS NULL
        AND ${table.valueHash} IS NULL
        AND ${table.valueMasked} IS NULL
        AND ${table.valuePlain} IS NULL
      END`,
    ),
    check(
      'chk_identifier_key_version',
      sql`(${table.keyVersion} IS NULL) = (${table.valueEncrypted} IS NULL)`,
    ),
    // DPDP: Aadhaar/PAN must never land in value_plain, even if the encrypted path is also set.
    check(
      'chk_identifier_sensitive_encrypted',
      sql`${table.deletedAt} IS NOT NULL OR ${table.type} NOT IN ('AADHAAR', 'PAN') OR (
        ${table.valuePlain} IS NULL
        AND ${table.valueEncrypted} IS NOT NULL
        AND ${table.valueHash} IS NOT NULL
        AND ${table.valueMasked} IS NOT NULL
      )`,
    ),
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),
    /** One number of each type per person in an institute. */
    uniqueIndex('uq_identifier_user_type')
      .on(table.tenantId, table.userId, table.type)
      .where(sql`${table.deletedAt} IS NULL`),
    /** One person per Aadhaar or PAN in an institute; a removed row releases the number. */
    uniqueIndex('uq_identifier_tenant_hash')
      .on(table.tenantId, table.type, table.valueHash)
      .where(sql`${table.valueHash} IS NOT NULL AND ${table.deletedAt} IS NULL`),
    index('idx_user_identifiers_user_id').on(table.userId),
    ...tenantPolicies('user_identifiers'),
  ],
);
