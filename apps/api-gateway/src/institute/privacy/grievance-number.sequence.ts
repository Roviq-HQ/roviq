import { BusinessException, ErrorCode, GRIEVANCE_NUMBER_SEQUENCE } from '@roviq/common-types';
import { type DrizzleDB, tenantSequences } from '@roviq/database';
import { sql } from 'drizzle-orm';

/**
 * Take the next `GRV-000123` number. Call inside the transaction that inserts the grievance, so a
 * failed insert rolls the counter back and the series has no gaps.
 */
export async function nextGrievanceNumber(tx: DrizzleDB, tenantId: string): Promise<string> {
  await tx
    .insert(tenantSequences)
    .values({
      tenantId,
      sequenceName: GRIEVANCE_NUMBER_SEQUENCE,
      currentValue: 0n,
      formatTemplate: 'GRV-{value:06d}',
    })
    .onConflictDoNothing();

  const result = await tx.execute<{ formatted: string }>(
    sql`SELECT formatted FROM next_sequence_value(${tenantId}::uuid, ${GRIEVANCE_NUMBER_SEQUENCE})`,
  );
  const row = result.rows[0];
  if (!row) {
    throw new BusinessException(ErrorCode.NOT_FOUND, 'The grievance number series was not found');
  }
  return row.formatted;
}
