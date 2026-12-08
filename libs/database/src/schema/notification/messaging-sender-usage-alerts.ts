import { sql } from 'drizzle-orm';
import {
  check,
  date,
  pgPolicy,
  pgTable,
  smallint,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { roviqAdmin } from '../common/rls-policies.ts';
import { institutes } from '../tenant/institutes.ts';
import { messagingSenders } from './messaging-senders.ts';

/**
 * One row per level of a sender's daily limit that was reached on a day, so each level is
 * alerted once however many messages reach it at the same moment. Append-only and platform
 * role only.
 */
export const messagingSenderUsageAlerts = pgTable(
  'messaging_sender_usage_alerts',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    senderId: uuid('sender_id')
      .notNull()
      .references(() => messagingSenders.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    /** The institute whose share of the platform's sender was reached; NULL for the sender itself. */
    instituteId: uuid('institute_id').references(() => institutes.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
    /** The calendar day in India. */
    day: date().notNull(),
    /** Percent of the limit. */
    threshold: smallint().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('messaging_sender_usage_alerts_key')
      .on(table.senderId, table.instituteId, table.day, table.threshold)
      .nullsNotDistinct(),
    check(
      'chk_messaging_sender_usage_alerts_threshold',
      sql`"threshold" IN (50, 60, 70, 80, 90, 100)`,
    ),
    pgPolicy('messaging_sender_usage_alerts_admin_select', {
      for: 'select',
      to: roviqAdmin,
      using: sql`true`,
    }),
    pgPolicy('messaging_sender_usage_alerts_admin_insert', {
      for: 'insert',
      to: roviqAdmin,
      withCheck: sql`true`,
    }),
  ],
);
