import type { AuditEventData } from './types.ts';

export abstract class AuditWriteRepository {
  abstract batchInsert(events: AuditEventData[]): Promise<void>;
}
