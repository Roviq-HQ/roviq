import type { AbilityRule } from '@roviq/common-types';
import { sql } from 'drizzle-orm';
import { boolean, index, jsonb, pgPolicy, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../auth/users.ts';
import { entityColumns } from '../common/columns.ts';
import { roviqAdmin, roviqReseller } from '../common/rls-policies.ts';
import { roles } from '../tenant/roles.ts';
import { resellers } from './resellers.ts';

export const resellerMemberships = pgTable(
  'reseller_memberships',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    resellerId: uuid('reseller_id')
      .notNull()
      .references(() => resellers.id),
    abilities: jsonb().$type<AbilityRule[]>().default([]),
    isActive: boolean('is_active').default(true).notNull(),
    ...entityColumns,
  },
  (table) => [
    uniqueIndex('uq_reseller_membership')
      .on(table.userId, table.resellerId)
      .where(sql`${table.deletedAt} IS NULL`),
    index('reseller_memberships_reseller_id_idx').on(table.resellerId),
    // Reseller can manage their own memberships
    pgPolicy('reseller_membership_own', {
      for: 'all',
      to: roviqReseller,
      using: sql`reseller_id = current_setting('app.current_reseller_id', true)::uuid`,
      withCheck: sql`reseller_id = current_setting('app.current_reseller_id', true)::uuid`,
    }),
    // Admin has full access
    pgPolicy('reseller_membership_admin', {
      for: 'all',
      to: roviqAdmin,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);
