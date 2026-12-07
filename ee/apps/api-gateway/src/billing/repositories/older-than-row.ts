import { BusinessException, ErrorCode } from '@roviq/common-types';
import type { DrizzleDB } from '@roviq/database';
import { isUUID } from 'class-validator';
import { and, eq, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';

type ListedTable = PgTable & { createdAt: PgColumn; id: PgColumn };

/**
 * The rows after `afterId` in a list ordered by (created_at DESC, id DESC). The row's time is
 * read as text, which keeps the microseconds a `Date` drops. An id that names no row the caller
 * can read, or none inside `scope` (the institute an institute's list is narrowed to), is refused.
 */
export async function olderThanRow(
  tx: DrizzleDB,
  table: ListedTable,
  afterId: string,
  scope?: SQL,
): Promise<SQL> {
  if (!isUUID(afterId)) throw new BusinessException(ErrorCode.VALIDATION_FAILED, 'Invalid cursor');
  const [row] = await tx
    .select({ createdAt: sql<string>`${table.createdAt}::text` })
    .from(table)
    .where(and(eq(table.id, afterId), scope))
    .limit(1);
  if (!row) throw new BusinessException(ErrorCode.VALIDATION_FAILED, 'Invalid cursor');
  return sql`(${table.createdAt}, ${table.id}) < (${row.createdAt}::timestamptz, ${afterId}::uuid)`;
}
