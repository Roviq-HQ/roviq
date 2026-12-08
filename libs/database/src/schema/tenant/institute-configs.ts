import {
  CLOSED_ENQUIRY_RETENTION_MONTHS,
  type DataRetention,
  DEFAULT_SECTION_STRENGTH_NORMS,
  DEFAULT_TC_CLEARANCE_DEPARTMENTS,
  type ErasurePolicy,
  type GrievanceContact,
  NON_ADMITTED_APPLICATION_RETENTION_DAYS,
  TC_CLEARANCE_DEPARTMENT_VALUES,
  type TcClearanceDepartment,
} from '@roviq/common-types';
import { sql } from 'drizzle-orm';
import { check, foreignKey, jsonb, pgTable, time, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { tenantColumns } from '../common/columns.ts';
import { attendanceType } from '../common/enums.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { institutes } from './institutes.ts';

// ── JSONB type definitions ─────────────────────────────

export type ShiftConfig = {
  name: string;
  /** ISO time format: HH:MM (e.g., "07:30") */
  start: string;
  /** ISO time format: HH:MM (e.g., "13:00") */
  end: string;
};

export type TermConfig = {
  label: string;
  /** ISO date format: YYYY-MM-DD */
  startDate: string;
  /** ISO date format: YYYY-MM-DD */
  endDate: string;
};

export type SectionStrengthNorms = {
  /** Ideal number of students per section (e.g., 40 for CBSE) */
  optimal: number;
  /** Absolute maximum students allowed per section (e.g., 45 for CBSE through 2025-26) */
  hardMax: number;
  /** Whether the institute can request exemptions to exceed hardMax */
  exemptionAllowed: boolean;
};

export type AdmissionNumberConfig = {
  /** Template with `{prefix}`, `{year}`, `{value:04d}` placeholders */
  format: string;
  /** `'YYYY'` or `'YY-YY'` for the year portion */
  year_format: string;
  /** Map from standard numeric_order to prefix string (e.g., `{ "-3": "N-", "-2": "L-" }`) */
  prefixes: Record<string, string>;
  /** From this numeric_order onwards, no prefix is used */
  no_prefix_from_class: number;
};

/**
 * One period of `data_retention`: the key is present, and holds JSON null or a whole number
 * inside the bounds. The cast runs only on a value already known to be digits.
 */
function retentionPeriodIsValid(key: string, bounds: { min: number; max: number }) {
  const value = sql.raw(`"data_retention"->'${key}'`);
  return sql`CASE
      WHEN jsonb_typeof(${value}) = 'null' THEN true
      WHEN jsonb_typeof(${value}) = 'number' AND (${value})::text ~ '^[0-9]{1,5}$'
        THEN (${value})::text::integer BETWEEN ${sql.raw(String(bounds.min))} AND ${sql.raw(String(bounds.max))}
      ELSE false
    END`;
}

// ── Table definition ───────────────────────────────────

export const instituteConfigs = pgTable(
  'institute_configs',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    attendanceType: attendanceType('attendance_type').default('DAILY').notNull(),
    openingTime: time('opening_time'),
    closingTime: time('closing_time'),
    shifts: jsonb().$type<ShiftConfig[]>().default([]),
    notificationPreferences: jsonb('notification_preferences')
      .$type<Record<string, unknown>>()
      .default({}),
    payrollConfig: jsonb('payroll_config').$type<Record<string, unknown>>().default({}),
    gradingSystem: jsonb('grading_system').$type<Record<string, unknown>>().default({}),
    termStructure: jsonb('term_structure').$type<TermConfig[]>().default([]),
    /** CBSE/board-mandated section size constraints — optimal, hard max, and exemption rules */
    sectionStrengthNorms: jsonb('section_strength_norms')
      .$type<SectionStrengthNorms>()
      .default({ ...DEFAULT_SECTION_STRENGTH_NORMS }),
    /**
     * Controls how admission numbers are auto-generated per institute.
     *
     * - `format`: template with `{prefix}`, `{year}`, `{value:04d}` placeholders
     * - `year_format`: `'YYYY'` or `'YY-YY'` for the year portion
     * - `prefixes`: map from numeric_order (standard) to prefix string
     *   (-3=Nursery→"N-", -2=LKG→"L-", -1=UKG→"U-", 1=Class 1→"A-")
     * - `no_prefix_from_class`: from this numeric_order onwards, no prefix is used
     */
    admissionNumberConfig: jsonb('admission_number_config')
      .$type<AdmissionNumberConfig>()
      .default({
        format: '{prefix}{year}/{value:04d}',
        year_format: 'YYYY',
        prefixes: { '-3': 'N-', '-2': 'L-', '-1': 'U-', '1': 'A-' },
        no_prefix_from_class: 2,
      }),
    /** Whom a family contacts about personal data; shown with the privacy notice. */
    grievanceContact: jsonb('grievance_contact').$type<GrievanceContact>(),
    /**
     * How long the institute keeps closed enquiries and applications that did not lead to an
     * admission. NULL, or a period of null, is off: nothing is erased automatically.
     */
    dataRetention: jsonb('data_retention').$type<DataRetention>(),
    /** What an erasure request erases here. NULL: not set up, and no request can be approved. */
    erasurePolicy: jsonb('erasure_policy').$type<ErasurePolicy>(),
    /**
     * The departments that sign off before a Transfer Certificate is prepared here, in the order
     * they are shown. Empty: this institute asks for no clearance.
     */
    tcClearanceDepartments: jsonb('tc_clearance_departments')
      .$type<TcClearanceDepartment[]>()
      .notNull()
      .default([...DEFAULT_TC_CLEARANCE_DEPARTMENTS]),
    ...tenantColumns,
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('cascade')
      .onUpdate('cascade'),
    uniqueIndex('institute_configs_tenant_id_key')
      .on(table.tenantId)
      .where(sql`${table.deletedAt} IS NULL`),
    // The bounds hold for every role: a period too short to be meant cannot be stored.
    check(
      'chk_institute_configs_data_retention',
      sql`${table.dataRetention} IS NULL OR (
        jsonb_typeof(${table.dataRetention}) = 'object'
        AND ${table.dataRetention} - 'closedEnquiryMonths' - 'nonAdmittedApplicationDays' = '{}'::jsonb
        AND ${retentionPeriodIsValid('closedEnquiryMonths', CLOSED_ENQUIRY_RETENTION_MONTHS)}
        AND ${retentionPeriodIsValid('nonAdmittedApplicationDays', NON_ADMITTED_APPLICATION_RETENTION_DAYS)}
      )`,
    ),
    check(
      'chk_institute_configs_erasure_policy',
      sql`${table.erasurePolicy} IS NULL OR jsonb_typeof(${table.erasurePolicy}) = 'object'`,
    ),
    // Known departments only, for every role: a key no screen can show is never stored.
    check(
      'chk_institute_configs_tc_clearance_departments',
      sql`jsonb_typeof(${table.tcClearanceDepartments}) = 'array'
        AND ${table.tcClearanceDepartments} <@ ${sql.raw(`'${JSON.stringify(TC_CLEARANCE_DEPARTMENT_VALUES)}'::jsonb`)}`,
    ),
    ...tenantPolicies('institute_configs'),
  ],
);
