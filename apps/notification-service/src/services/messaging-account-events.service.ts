import { Injectable, Logger } from '@nestjs/common';
import {
  MESSAGING_SENDER_STATE_MACHINE,
  MessagingAccountAlert,
  MessagingSenderStatus,
  NotificationChannel,
} from '@roviq/common-types';
import { senderBreakerName } from '@roviq/redis';
import { ProviderBreaker } from '../delivery/rate/provider-breaker';
import type { AccountEvent } from '../delivery/whatsapp/account-events';
import { SenderUsageAlerts } from '../delivery/whatsapp/sender-usage-alerts';
import {
  type AccountEventDecision,
  type AccountSenderState,
  MessagingAccountRepository,
} from '../repositories/messaging-account.repository';
import { NotificationMetrics } from '../telemetry/notification-metrics';

/** What an event does to the account's senders, and whether the platform is alerted. */
export function decideAccountEvent(
  event: AccountEvent,
  senders: readonly AccountSenderState[],
): AccountEventDecision {
  const blockIds = event.blocks
    ? senders
        .filter(({ status }) =>
          MESSAGING_SENDER_STATE_MACHINE.canTransition(status, MessagingSenderStatus.BLOCKED),
        )
        .map(({ id }) => id)
    : [];
  return { blockIds, alert: alertOf(event, senders) };
}

function alertOf(
  event: AccountEvent,
  senders: readonly AccountSenderState[],
): MessagingAccountAlert | null {
  if (event.blocks && senders.some(({ scope }) => scope === 'platform')) {
    return MessagingAccountAlert.PLATFORM_RESTRICTED;
  }
  if (event.alert !== null) return event.alert;
  const { dailyLimit } = event;
  const lowered =
    typeof dailyLimit === 'number' &&
    senders.some((s) => s.concerned && dailyLimit < (s.providerDailyLimit ?? s.dailyCap));
  return lowered ? MessagingAccountAlert.LIMIT_LOWERED : null;
}

/**
 * Acts on what the provider reports about an account or a number (ROV-334). A restriction blocks
 * every sender of the account; the end of one never activates a sender, a platform admin does.
 */
@Injectable()
export class MessagingAccountEvents {
  private readonly logger = new Logger(MessagingAccountEvents.name);

  constructor(
    private readonly accounts: MessagingAccountRepository,
    private readonly breaker: ProviderBreaker,
    private readonly usage: SenderUsageAlerts,
    private readonly metrics: NotificationMetrics,
  ) {}

  async handle(events: readonly AccountEvent[]): Promise<void> {
    for (const event of events) await this.apply(event);
  }

  private async apply(event: AccountEvent): Promise<void> {
    const result = await this.accounts.record(event, (senders) =>
      decideAccountEvent(event, senders),
    );
    if (result.kind === 'unknown_account') {
      this.logger.warn(`Event ${event.field} for an account without a sender here; ignored`);
    }
    if (result.kind !== 'recorded') return;
    this.logger.log(
      `Account event ${event.field} ${event.kind}: ${result.alert ?? 'kept'}, ${result.blocked.length} sender(s) blocked`,
    );
    for (const { id, provider } of result.blocked) await this.openBreaker(id, provider);
    // A lower limit moves the share of it that is used.
    for (const id of result.limitChanged) this.usage.check(id, null);
  }

  /** For sends that chose the sender before it was blocked; its status alone stops the rest. */
  private async openBreaker(senderId: string, provider: string): Promise<void> {
    try {
      if (await this.breaker.trip(senderBreakerName(senderId))) {
        this.metrics.breakerOpened(NotificationChannel.WHATSAPP, provider, 'WA_SENDER_BLOCKED');
      }
    } catch (err) {
      this.logger.error({ err, senderId }, 'Could not open the breaker of a blocked sender');
    }
  }
}
