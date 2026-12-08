import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { tenantColumns } from '../common/columns.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { institutes } from '../tenant/institutes.ts';

/**
 * Versioned privacy notices per institute per language.
 *
 * DPDP Section 5 and Rule 3 require privacy notices to be:
 * - Standalone and independently understandable
 * - Available in at least English and Hindi
 * - Versioned (new version doesn't invalidate old consents)
 *
 * A notice is never edited once stored: `roviq_app` may update only `is_active` and the
 * tracking columns (column grants), so publishing a new version retires the old one and
 * the text a consent record points at stays as the guardian saw it.
 *
 * Three-tier RLS enforced.
 */
export const privacyNotices = pgTable(
  'privacy_notices',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    /** Version number — monotonically increasing per tenant */
    noticeVersion: integer('notice_version').notNull(),
    /** Language code — 'en', 'hi', 'ur', etc. At least English and Hindi required */
    language: varchar('language', { length: 10 }).notNull().default('en'),
    /** Full text of the privacy notice */
    content: text('content').notNull(),
    /** Whether this is the currently active notice (shown to new guardians) */
    isActive: boolean('is_active').notNull().default(false),
    /** When this notice version was published */
    publishedAt: timestamp('published_at', { withTimezone: true }),

    ...tenantColumns,
  },
  (table) => [
    // The target of every same-institute foreign key to this table.
    uniqueIndex('privacy_notices_id_tenant_key').on(table.id, table.tenantId),
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),

    /** One version per language per tenant */
    uniqueIndex('uq_notice_version')
      .on(table.tenantId, table.noticeVersion, table.language)
      .where(sql`${table.deletedAt} IS NULL`),

    /** One active notice per language per tenant */
    uniqueIndex('uq_privacy_notice_active')
      .on(table.tenantId, table.language)
      .where(sql`${table.isActive} AND ${table.deletedAt} IS NULL`),

    check(
      'chk_privacy_notice_published',
      sql`NOT ${table.isActive} OR ${table.publishedAt} IS NOT NULL`,
    ),

    ...tenantPolicies('privacy_notices'),
  ],
);
