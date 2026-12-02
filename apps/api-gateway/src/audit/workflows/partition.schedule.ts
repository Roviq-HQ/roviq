import type { LoggerService } from '@nestjs/common';
import { ensureSchedule } from '@roviq/temporal';
import type { ScheduleClient, ScheduleOptions } from '@temporalio/client';

export const AUDIT_MAINTENANCE_TASK_QUEUE = 'audit-maintenance';
export const AUDIT_PARTITION_SCHEDULE_ID = 'audit-partition-cron';

/**
 * 2 AM UTC on the 25th of each month: next month's partition five days early, then retention
 * (detach partitions past one year) and a health check. AuditPartitionMaintainer creates
 * partitions at boot and daily too; only this workflow enforces retention.
 */
const AUDIT_PARTITION_SCHEDULE = {
  spec: { calendars: [{ hour: 2, minute: 0, dayOfMonth: 25 }] },
  action: {
    type: 'startWorkflow',
    workflowType: 'auditPartitionManagement',
    taskQueue: AUDIT_MAINTENANCE_TASK_QUEUE,
  },
  policies: { overlap: 'SKIP', catchupWindow: '24 hours' },
} satisfies Omit<ScheduleOptions, 'scheduleId'>;

/** Brings the partition schedule to the spec above, creating it when it does not exist. */
export function ensureAuditPartitionSchedule(
  schedules: ScheduleClient,
  logger: Pick<LoggerService, 'log'>,
): Promise<'created' | 'updated' | 'exists'> {
  return ensureSchedule(schedules, AUDIT_PARTITION_SCHEDULE_ID, AUDIT_PARTITION_SCHEDULE, logger);
}
