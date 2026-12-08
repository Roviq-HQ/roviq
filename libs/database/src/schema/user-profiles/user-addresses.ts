import { sql } from 'drizzle-orm';
import { foreignKey, index, jsonb, pgTable, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from '../auth/users.ts';
import { tenantColumns } from '../common/columns.ts';
import { addressType } from '../common/enums.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { institutes } from '../tenant/institutes.ts';

/** Geographic coordinates for OASIS geo-tagging */
export type Coordinates = {
  lat: number;
  lng: number;
};

/**
 * Addresses an institute holds of a person. Each institute has its own rows; another institute of
 * the same person cannot read them.
 *
 * A person has at most one address per type (permanent, current, emergency) in an institute.
 * District field is essential for Indian government reporting (UDISE+, Shala Darpan).
 */
export const userAddresses = pgTable(
  'user_addresses',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    /**
     * Address type:
     * - `permanent`: legal/domicile address (used for government reporting, TC issuance)
     * - `current`: current residential address (used for communication)
     * - `emergency`: emergency contact address (used for safety/medical situations)
     */
    type: addressType('type').notNull(),
    line1: varchar('line1', { length: 255 }).notNull(),
    line2: varchar('line2', { length: 255 }),
    line3: varchar('line3', { length: 255 }),
    city: varchar('city', { length: 100 }).notNull(),
    /** District — essential for UDISE+ DCF and Shala Darpan government reporting */
    district: varchar('district', { length: 100 }),
    state: varchar('state', { length: 100 }).notNull(),
    country: varchar('country', { length: 50 }).notNull().default('India'),
    postalCode: varchar('postal_code', { length: 10 }).notNull(),
    /** Geographic coordinates { lat, lng } — used for OASIS geo-tagging */
    coordinates: jsonb().$type<Coordinates>(),

    ...tenantColumns,
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),
    /** One address per type per person in an institute */
    uniqueIndex('uq_address_user_type')
      .on(table.tenantId, table.userId, table.type)
      .where(sql`${table.deletedAt} IS NULL`),
    index('idx_user_addresses_user_id').on(table.userId),
    ...tenantPolicies('user_addresses'),
  ],
);
