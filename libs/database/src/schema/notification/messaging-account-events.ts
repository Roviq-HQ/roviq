import { MESSAGING_ACCOUNT_ALERT_VALUES } from '@roviq/common-types';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { roviqAdmin, roviqApp, roviqReseller } from '../common/rls-policies.ts';
import { messagingSenders } from './messaging-senders.ts';

/**
 * What the provider reported about an account a live sender belongs to, or about one of its
 * numbers (ROV-334): the history behind a blocked sender or a lowered limit. Append-only for
 * every role. `detail` holds only the keys the code lists per field: never a person, a name, a
 * phone number or free text. An institute may read the rows about its own sender and about that
 * sender's account as a whole, not those about another number of the account; a reseller reads
 * none.
 */
export const messagingAccountEvents = pgTable(
  'messaging_account_events',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    /** The provider account (`messaging_senders.provider_account_id`). */
    providerAccountId: text('provider_account_id').notNull(),
    /** The event is about one number, not the account as a whole. */
    aboutNumber: boolean('about_number').default(true).notNull(),
    /** The sender of that number; NULL when it is no sender here. */
    senderId: uuid('sender_id').references(() => messagingSenders.id, {
      onDelete: 'restrict',
      onUpdate: 'cascade',
    }),
    /** The webhook field the event came under. */
    field: text().notNull(),
    /** The provider's word for what happened, upper case; `UNKNOWN` when it gave none. */
    kind: text().notNull(),
    /** Hash of the event, so a repeated one is stored and acted on once. */
    eventKey: text('event_key').notNull(),
    /** Why the platform is alerted; NULL for an event that is only kept. */
    alert: text().$type<(typeof MESSAGING_ACCOUNT_ALERT_VALUES)[number]>(),
    detail: jsonb().$type<Record<string, string | number | string[]>>().default({}).notNull(),
    /** When the provider says it happened; NULL when the event carried no time. */
    occurredAt: timestamp('occurred_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'chk_messaging_account_events_alert',
      sql`"alert" IS NULL OR "alert" IN (${sql.raw(
        MESSAGING_ACCOUNT_ALERT_VALUES.map((v) => `'${v}'`).join(', '),
      )})`,
    ),
    check('chk_messaging_account_events_sender', sql`"sender_id" IS NULL OR "about_number"`),
    index('messaging_account_events_sender_id_idx').using(
      'btree',
      table.senderId.asc().nullsLast(),
    ),
    uniqueIndex('messaging_account_events_event_key').using(
      'btree',
      table.providerAccountId.asc().nullsLast(),
      table.eventKey.asc().nullsLast(),
    ),
    index('messaging_account_events_account_received_idx').using(
      'btree',
      table.providerAccountId.asc().nullsLast(),
      table.receivedAt.desc().nullsLast(),
    ),
    index('messaging_account_events_alert_idx')
      .using('btree', table.receivedAt.desc().nullsLast())
      .where(sql`alert IS NOT NULL`),

    // The account of the institute's own live sender as a whole, and that sender's own number.
    pgPolicy('messaging_account_events_app_select', {
      for: 'select',
      to: roviqApp,
      using: sql`EXISTS (
        SELECT 1 FROM messaging_senders s
         WHERE s.scope = 'institute'
           AND s.deleted_at IS NULL
           AND s.tenant_id = current_setting('app.current_tenant_id', true)::uuid
           AND s.provider_account_id = messaging_account_events.provider_account_id
           AND (NOT messaging_account_events.about_number OR s.id = messaging_account_events.sender_id)
      )`,
    }),
    // Stated, not implied: a reseller reads no row (it has no grant either).
    pgPolicy('messaging_account_events_reseller_none', {
      for: 'select',
      to: roviqReseller,
      using: sql`false`,
    }),
    pgPolicy('messaging_account_events_admin_select', {
      for: 'select',
      to: roviqAdmin,
      using: sql`true`,
    }),
    pgPolicy('messaging_account_events_admin_insert', {
      for: 'insert',
      to: roviqAdmin,
      withCheck: sql`true`,
    }),
  ],
);
