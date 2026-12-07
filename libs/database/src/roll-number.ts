import { type AnyColumn, type SQL, type SQLWrapper, sql } from 'drizzle-orm';

/** The partial unique index that keeps a roll number to one live student of a section in a year. */
export const ROLL_NUMBER_UNIQUE_INDEX = 'uq_student_academics_section_roll';

/**
 * Number-like text in reading order: digit-only values as numbers (2 before 10), then any other
 * value as text, NULL last in both directions. The CASE keeps the cast away from non-digit values.
 */
export function numericTextOrder(
  column: AnyColumn | SQLWrapper,
  direction: 'asc' | 'desc' = 'asc',
): SQL[] {
  const dir = sql.raw(direction === 'asc' ? 'ASC' : 'DESC');
  return [
    sql`CASE WHEN ${column} ~ '^[0-9]+$' THEN ${column}::numeric END ${dir} NULLS LAST`,
    sql`${column} ${dir} NULLS LAST`,
  ];
}
