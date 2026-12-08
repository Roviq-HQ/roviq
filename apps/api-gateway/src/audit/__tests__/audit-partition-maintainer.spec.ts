import { createMock } from '@golevelup/ts-vitest';
import { DrizzleQueryError } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditPartitionMaintainer } from '../audit-partition-maintainer.ts';
import type { AuditPartitionRepository } from '../repositories/audit-partition.repository.ts';

function queryError(code: string): DrizzleQueryError {
  const cause = new DatabaseError('refused', 0, 'error');
  cause.code = code;
  return new DrizzleQueryError('select ensure_monthly_partition($1, $2)', [], cause);
}

describe('AuditPartitionMaintainer at boot', () => {
  const partitions = createMock<AuditPartitionRepository>();
  let maintainer: AuditPartitionMaintainer;

  beforeEach(() => {
    vi.useFakeTimers();
    partitions.ensureMonthsAhead.mockReset();
    maintainer = new AuditPartitionMaintainer(partitions);
  });

  afterEach(() => {
    maintainer.onModuleDestroy();
    vi.useRealTimers();
  });

  it('asks again when the tables were locked, and starts once the call goes through', async () => {
    partitions.ensureMonthsAhead
      .mockRejectedValueOnce(queryError('55P03'))
      .mockRejectedValueOnce(queryError('55P03'))
      .mockResolvedValueOnce(undefined);

    const boot = maintainer.onModuleInit();
    await vi.advanceTimersByTimeAsync(4000);
    await boot;

    expect(partitions.ensureMonthsAhead).toHaveBeenCalledTimes(3);
  });

  it('refuses to start when the tables stay locked for five attempts', async () => {
    partitions.ensureMonthsAhead.mockRejectedValue(queryError('55P03'));

    const boot = expect(maintainer.onModuleInit()).rejects.toBeInstanceOf(DrizzleQueryError);
    await vi.advanceTimersByTimeAsync(8000);
    await boot;

    expect(partitions.ensureMonthsAhead).toHaveBeenCalledTimes(5);
  });

  it('does not retry any other failure', async () => {
    partitions.ensureMonthsAhead.mockRejectedValue(queryError('42501'));

    await expect(maintainer.onModuleInit()).rejects.toBeInstanceOf(DrizzleQueryError);

    expect(partitions.ensureMonthsAhead).toHaveBeenCalledTimes(1);
  });
});
