import type { NotificationConfigRecord } from './types.ts';

export abstract class NotificationConfigReadRepository {
  abstract findByTenantAndType(
    tenantId: string,
    notificationType: string,
  ): Promise<NotificationConfigRecord | null>;
}
