import { entityColumns, resellers, roviqAdmin, roviqReseller } from '@roviq/database';
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { gatewayConfigStatus } from './enums.ts';

export const gatewayConfigs = pgTable(
  'payment_gateway_configs',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    resellerId: uuid('reseller_id')
      .notNull()
      .references(() => resellers.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    provider: varchar({ length: 50 }).notNull(),
    status: gatewayConfigStatus().default('ACTIVE').notNull(),
    displayName: varchar('display_name', { length: 255 }),
    isDefault: boolean('is_default').default(false).notNull(),
    /** AES-256-GCM encrypted blob — NEVER log or return in API responses */
    credentials: jsonb(),
    /** Encrypted webhook verification secret */
    webhookSecret: text('webhook_secret'),
    testMode: boolean('test_mode').default(false).notNull(),
    supportedMethods: jsonb('supported_methods').default([]).notNull(),
    ...entityColumns,
  },
  (table) => [
    index('gwc_reseller_id_idx').on(table.resellerId),
    index('gwc_reseller_provider_idx').on(table.resellerId, table.provider),
    // Online orders go to the default config, so a reseller has at most one.
    uniqueIndex('gwc_reseller_default_key')
      .on(table.resellerId)
      .where(sql`is_default AND deleted_at IS NULL`),
    // Reseller: full CRUD on own gateway configs. Soft-delete visibility
    // lives in `gatewayConfigsLive`, not RLS — see drizzle-database skill.
    pgPolicy('gwc_reseller_all', {
      for: 'all',
      to: roviqReseller,
      using: sql`reseller_id = current_setting('app.current_reseller_id', true)::uuid`,
      withCheck: sql`reseller_id = current_setting('app.current_reseller_id', true)::uuid`,
    }),
    // NO roviq_app policy — institute users must NEVER see gateway credentials
    // Admin: break-glass full access
    pgPolicy('gwc_admin_all', {
      for: 'all',
      to: roviqAdmin,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);
