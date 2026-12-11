import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload } from '@nestjs/microservices';
import { EVENT_PATTERNS, eventPayloadSchemas, JetStreamContext } from '@roviq/nats-jetstream';
import { RecipientReadRepository } from '../repositories/recipient-read.repository.ts';
import { NotificationDispatcher } from '../services/notification-dispatcher.service.ts';
import {
  instituteAudience,
  RecipientResolver,
  sourceOf,
} from '../services/recipient-resolver.service.ts';

const SUBJECT = EVENT_PATTERNS.NOTIFICATION.RESELLER_DELETED;

/**
 * `NOTIFICATION.reseller.deleted`: tells the admins the event names that the platform manages their
 * institute directly (ROV-294). The gateway names them inside the deletion's transaction; each is
 * read again as the institute, so one who has left since, or is not of it, gets nothing. The
 * dedupe key is the deletion and the institute, so a repeated event tells nobody twice.
 */
@Controller()
export class ResellerListener {
  private readonly logger = new Logger(ResellerListener.name);

  constructor(
    private readonly dispatcher: NotificationDispatcher,
    private readonly recipients: RecipientResolver,
    private readonly names: RecipientReadRepository,
  ) {}

  @EventPattern<string>(SUBJECT, {
    stream: 'NOTIFICATION',
    durable: 'notification-reseller-deleted',
  })
  async handleDeleted(@Payload() data: unknown, @Ctx() ctx: JetStreamContext): Promise<void> {
    const event = eventPayloadSchemas[SUBJECT].parse(data);
    const { tenantId, resellerId, resellerName, deletedAt, adminMembershipIds } = event;
    const instituteName = await this.names.findInstituteName(tenantId);
    if (!instituteName) {
      this.logger.warn({ tenantId }, 'Institute not found; its admins are not told');
      return;
    }
    const members = await Promise.all(
      adminMembershipIds.map((membershipId) => this.recipients.member(tenantId, membershipId)),
    );
    const admins = members.filter((member) => member !== null);
    if (admins.length === 0) {
      this.logger.warn({ tenantId }, 'No admin of the institute is left to tell');
      return;
    }
    await this.dispatcher.dispatch({
      message: { type: 'RESELLER_DELETED', params: { resellerId, resellerName, instituteName } },
      audience: instituteAudience(tenantId),
      recipients: admins.map((admin) => admin.recipient),
      recipientsRef: null,
      source: sourceOf(ctx),
      dedupeKey: `reseller-deleted:${resellerId}:${deletedAt}:${tenantId}`,
      inApp: true,
      // One admin reading it does not inform the others.
      readingEndsFlow: false,
    });
  }
}
