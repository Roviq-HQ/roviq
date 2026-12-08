import { sql } from 'drizzle-orm';
import { boolean, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { entityColumns } from '../common/columns.ts';
import { selfPolicies, userScopedPolicies } from '../common/rls-policies.ts';
import { users } from './users.ts';

export const phoneNumbers = pgTable(
  'phone_numbers',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    countryCode: text('country_code').notNull(),
    number: text().notNull(),
    label: text().default('personal').notNull(),
    isPrimary: boolean('is_primary').default(false).notNull(),
    isWhatsapp: boolean('is_whatsapp').default(false).notNull(),
    isVerified: boolean('is_verified').default(false).notNull(),
    ...entityColumns,
  },
  (table) => [
    // A typed number is contact data and may repeat; only a verified number has one owner.
    uniqueIndex('phone_numbers_country_code_number_key')
      .using('btree', table.countryCode.asc().nullsLast(), table.number.asc().nullsLast())
      .where(sql`${table.isVerified} = true AND ${table.deletedAt} IS NULL`),
    index('phone_numbers_number_idx').on(table.countryCode, table.number),
    index('phone_numbers_user_id_idx').using('btree', table.userId.asc().nullsLast()),
    /** Partial unique: exactly one primary phone per user (enforced at DB level) */
    uniqueIndex('idx_phone_numbers_primary')
      .on(table.userId)
      .where(sql`${table.isPrimary} = true AND ${table.deletedAt} IS NULL`),
    // Writes are platform-only: the custom migration revokes them from roviq_app and roviq_reseller.
    ...userScopedPolicies('phone_numbers'),
    // A signed-in person keeps their own primary number.
    ...selfPolicies('phone_numbers', 'user_id', ['select', 'insert', 'update']),
  ],
);
