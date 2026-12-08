import { sql } from 'drizzle-orm';
import { boolean, pgPolicy, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../auth/users.ts';
import { entityColumns } from '../common/columns.ts';
import { roviqAdmin, selfPolicies } from '../common/rls-policies.ts';
import { instituteGroups } from './institute-groups.ts';
import { roles } from './roles.ts';

export const groupMemberships = pgTable(
  'group_memberships',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => instituteGroups.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    isActive: boolean('is_active').default(true).notNull(),
    ...entityColumns,
  },
  (table) => [
    uniqueIndex('group_memberships_user_group_key')
      .on(table.userId, table.groupId)
      .where(sql`${table.deletedAt} IS NULL`),
    // Groups are managed by platform admins only — no roviq_app or roviq_reseller policy.
    // A signed-in person reads their own group memberships.
    ...selfPolicies('group_memberships', 'user_id', ['select']),
    pgPolicy('group_memberships_admin_all', {
      for: 'all',
      to: roviqAdmin,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);
