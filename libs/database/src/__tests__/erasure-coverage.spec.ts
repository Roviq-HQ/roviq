/**
 * Every table that points at a person is decided by the erasure catalog: erased by a row, always
 * kept with a reason, or listed here as holding nothing about a student. A new table with a person
 * column fails this spec until someone decides.
 */
import {
  ERASURE_KEPT_TABLES,
  ERASURE_PROFILE_COLUMNS,
  ERASURE_ROW_TABLES,
} from '@roviq/common-types';
import { getTableName, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../schema/index.ts';

/** A reference to one of these makes a row about a person. */
const PERSON_TABLES = new Set([
  'users',
  'memberships',
  'student_profiles',
  'guardian_profiles',
  'enquiries',
  'admission_applications',
  'application_documents',
  'user_documents',
  'leaves',
  'notifications',
]);
/** Who wrote or decided a row says nothing about the student the row is about. */
const ACTOR_COLUMNS =
  /^(created_by|updated_by|deleted_by|verified_by|decided_by|uploaded_by|assigned_to|access_revoked_by|.*_by_membership_id|.*_by)$/;

/** Holds no data about a student: why. */
const NOT_ABOUT_STUDENTS: Readonly<Record<string, string>> = {
  attendance_sessions: 'the teacher who took it',
  auth_providers: 'sign-in account',
  bot_profiles: 'service accounts',
  device_tokens: 'sign-in account',
  files: 'reached through the records that point at them',
  group_memberships: 'people who manage a group of institutes',
  group_rules: 'rules, not people',
  institutes: 'the institute itself',
  platform_memberships: 'platform staff',
  refresh_tokens: 'sign-in account',
  reseller_memberships: 'reseller staff',
  sections: 'the class teacher',
  section_subjects: 'the teacher',
  staff_profiles: 'staff',
  staff_qualifications: 'staff',
  timetable_day_overrides: 'the teacher',
  timetable_entries: 'the teacher',
};

function personTables(): string[] {
  const found = new Set<string>();
  for (const value of Object.values(schema)) {
    if (!is(value, PgTable)) continue;
    const { foreignKeys } = getTableConfig(value);
    for (const key of foreignKeys) {
      const { columns, foreignTable } = key.reference();
      const about = columns.some(
        (column) => !ACTOR_COLUMNS.test(column.name) && column.name !== 'tenant_id',
      );
      if (about && PERSON_TABLES.has(getTableName(foreignTable))) found.add(getTableName(value));
    }
  }
  return [...found].sort();
}

const decided = new Set([
  ...Object.values(ERASURE_ROW_TABLES).flat(),
  ...Object.values(ERASURE_KEPT_TABLES).flat(),
]);

describe('erasure coverage of person tables', () => {
  it('should decide every table that points at a person', () => {
    const open = personTables().filter(
      (table) => !decided.has(table) && !(table in NOT_ABOUT_STUDENTS),
    );
    expect(open).toEqual([]);
  });

  it('should decide every column of the three profile tables', () => {
    const technical = new Set([
      'id',
      'tenant_id',
      'version',
      'created_at',
      'updated_at',
      'deleted_at',
      'created_by',
      'updated_by',
      'deleted_by',
    ]);
    for (const [name, decisions] of Object.entries(ERASURE_PROFILE_COLUMNS)) {
      const [table] = Object.values(schema).flatMap((value) =>
        is(value, PgTable) && getTableName(value) === name ? [value] : [],
      );
      if (!table) throw new Error(`no table ${name}`);
      const columns = getTableConfig(table)
        .columns.map((column) => column.name)
        .filter((column) => !technical.has(column));
      expect(Object.keys(decisions).sort(), name).toEqual(columns.sort());
      const erasedBy = new Map<string, readonly string[]>(Object.entries(ERASURE_ROW_TABLES));
      for (const [column, key] of Object.entries(decisions)) {
        expect(erasedBy.get(key) ?? [name], `${name}.${column}`).toContain(name);
      }
    }
  });

  it('should name only tables that exist', () => {
    const tables = new Set<string>(
      Object.values(schema).flatMap((value) => (is(value, PgTable) ? [getTableName(value)] : [])),
    );
    const named = [...decided, ...Object.keys(NOT_ABOUT_STUDENTS)];
    expect(named.filter((table) => !tables.has(table))).toEqual([]);
  });
});
