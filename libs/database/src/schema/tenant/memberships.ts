import type { AbilityRule } from '@roviq/common-types';
import { sql } from 'drizzle-orm';
import { check, foreignKey, index, jsonb, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../auth/users.ts';
import { sameTenantOrNoneForeignKey, tenantColumns } from '../common/columns.ts';
import { membershipStatus } from '../common/enums.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { institutes } from './institutes.ts';
import { roles } from './roles.ts';

export const memberships = pgTable(
  'memberships',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    roleId: uuid('role_id').notNull(),
    abilities: jsonb().$type<AbilityRule[]>().default([]),
    status: membershipStatus().default('ACTIVE').notNull(),
    ...tenantColumns,
  },
  (table) => [
    sameTenantOrNoneForeignKey('memberships_role_id_tenant_or_none_fkey', table.roleId, roles.id)
      .onDelete('restrict')
      .onUpdate('cascade'),
    // The target of every same-institute foreign key to this table.
    uniqueIndex('memberships_id_tenant_key').on(table.id, table.tenantId),
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),
    uniqueIndex('memberships_user_id_tenant_id_role_id_key').using(
      'btree',
      table.userId.asc().nullsLast(),
      table.tenantId.asc().nullsLast(),
      table.roleId.asc().nullsLast(),
    ),
    index('memberships_tenant_id_idx').using('btree', table.tenantId.asc().nullsLast()),
    index('memberships_tenant_id_role_id_idx').using(
      'btree',
      table.tenantId.asc().nullsLast(),
      table.roleId.asc().nullsLast(),
    ),
    // A member cannot end their own membership; another member of the institute does it.
    check(
      'chk_membership_not_ended_by_self',
      sql`${table.deletedBy} IS NULL OR ${table.deletedBy} <> ${table.userId}`,
    ),
    ...tenantPolicies('memberships'),
  ],
);
