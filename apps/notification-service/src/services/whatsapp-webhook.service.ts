import { Injectable, Logger } from '@nestjs/common';
import { ChannelAdapterError } from '../delivery/adapters/channel-adapter.ts';
import type { MarketingPreference } from '../delivery/whatsapp/marketing-preferences.ts';
import type { TemplateEvent } from '../delivery/whatsapp/template-events.ts';
import { TemplateSendability } from '../delivery/whatsapp/template-sendability.ts';
import { registeredTemplates } from '../delivery/whatsapp/template-submission.ts';
import type {
  InboundBatch,
  InboundMessage,
  InboundReceipt,
} from '../delivery/whatsapp/webhook-payload.ts';
import {
  errorCodeForProviderCode,
  WHATSAPP_CLOUD_PROVIDER,
} from '../delivery/whatsapp/whatsapp-cloud.client.ts';
import { WhatsAppCloud } from '../delivery/whatsapp/whatsapp-cloud.ts';
import { Clock } from '../delivery/whatsapp/whatsapp-route.ts';
import { MessagingInboundRepository } from '../repositories/messaging-inbound.repository.ts';
import { MessagingSenderRepository } from '../repositories/messaging-sender.repository.ts';
import { MessagingTemplateRepository } from '../repositories/messaging-template.repository.ts';
import type { MessagingSenderRecord } from '../repositories/types.ts';
import { NotificationMetrics } from '../telemetry/notification-metrics.ts';
import { CanarySelfTest } from './canary-self-test.service.ts';
import { eachSettled } from './each-settled.ts';
import { FlowArrivals } from './flow-arrivals.service.ts';
import { TemplateSyncStarter } from './template-sync-starter.service.ts';

/** Sent once when a person asks to stop. Both languages: the person's own is not known here. */
export const STOP_CONFIRMATION =
  'You will not get WhatsApp alerts from this number any more. This includes security alerts about your account; those still reach you by email and in the app. Send START to get WhatsApp alerts again.\n\n' +
  'अब आपको इस नंबर से व्हाट्सऐप नोटिफ़िकेशन नहीं मिलेंगे। इसमें आपके अकाउंट की सुरक्षा नोटिफ़िकेशन भी शामिल हैं; वे ईमेल और ऐप में मिलते रहेंगे। व्हाट्सऐप नोटिफ़िकेशन फिर से पाने के लिए START भेजें।';

/** Sent once when a person who stopped asks to get alerts again. */
export const START_CONFIRMATION =
  'You will get WhatsApp alerts from this number again. Send STOP to stop them.\n\n' +
  'अब आपको इस नंबर से व्हाट्सऐप नोटिफ़िकेशन फिर से मिलेंगे। इन्हें बंद करने के लिए STOP भेजें।';

/** The one reply a day to anything else a person writes. */
export const AUTO_REPLY =
  'This number only sends alerts, and messages sent here are not read. Please contact your institute directly. Send STOP to stop these alerts.\n\n' +
  'यह नंबर केवल नोटिफ़िकेशन भेजता है और यहाँ भेजे गए मैसेज पढ़े नहीं जाते। कृपया सीधे अपने संस्थान से संपर्क करें। ये नोटिफ़िकेशन बंद करने के लिए STOP भेजें।';

/** The day "one reply a day" is counted in. */
const REPLY_DAY_TIMEZONE = 'Asia/Kolkata';

/**
 * Acts on what the provider reports: delivery reports become delivery rows (a delivered one tells
 * its flow), STOP and START
 * change whether the person is sent to, anything else gets one fixed reply a day. Every step is safe to repeat,
 * and the institute is known only through the sender the event arrived on.
 */
@Injectable()
export class WhatsAppWebhookService {
  private readonly logger = new Logger(WhatsAppWebhookService.name);

  constructor(
    private readonly senders: MessagingSenderRepository,
    private readonly inbound: MessagingInboundRepository,
    private readonly cloud: WhatsAppCloud,
    private readonly clock: Clock,
    private readonly arrivals: FlowArrivals,
    private readonly metrics: NotificationMetrics,
    private readonly templates: MessagingTemplateRepository,
    private readonly sendability: TemplateSendability,
    private readonly starter: TemplateSyncStarter,
    private readonly selfTest: CanarySelfTest,
  ) {}

  /**
   * A template's state at the provider (ROV-333). An event about a template this system never
   * registered (the provider's test button sends sample names) changes nothing.
   */
  async handleTemplateEvents(events: readonly TemplateEvent[]): Promise<void> {
    const names = new Set(registeredTemplates().map((t) => t.name));
    const resync = new Set<string>();
    const apply = async (event: TemplateEvent) => {
      const changes = Object.keys(event.change).length > 0;
      const applied =
        changes &&
        (await this.templates.applyEvent(
          event.providerAccountId,
          event.name,
          event.language,
          event.change,
        ));
      this.sendability.forget(event.providerAccountId, event.name, event.language);
      // A canary's template can be sent from now on: prove it arrives (#689).
      if (applied && event.change.status === 'APPROVED') this.selfTest.templateApproved(event.name);
      // The code's own template without a row yet (the event overtook the sync that submitted
      // it), or an event that does not say where the template stands: read the account's list.
      if (names.has(event.name) && (event.resync || (changes && !applied)))
        resync.add(event.providerAccountId);
      else if (changes && !applied)
        this.logger.warn(
          `Template event ${event.field} for a template not registered here; ignored`,
        );
    };
    // A failure here answers 500, so the provider sends the events again.
    await eachSettled(
      [
        () => eachSettled(events, apply),
        () => eachSettled(resync, (account) => this.starter.start(account)),
      ],
      (step) => step(),
    );
  }

  async handle(batches: readonly InboundBatch[]): Promise<void> {
    await eachSettled(batches, async (batch) => {
      const sender = await this.senders.findByProviderNumber(
        WHATSAPP_CLOUD_PROVIDER,
        batch.providerNumberId,
      );
      if (!sender) {
        this.logger.warn('Webhook event for a number that is no sender here; ignored');
        return;
      }
      await eachSettled(
        [
          ...batch.receipts.map((receipt) => () => this.onReceipt(sender, receipt)),
          ...batch.messages.map((message) => () => this.onMessage(sender, message)),
        ],
        (step) => step(),
      );
    });
  }

  /** A person's choice about marketing messages from one number; alerts are not affected. */
  async handlePreferences(preferences: readonly MarketingPreference[]): Promise<void> {
    await eachSettled(preferences, async (preference) => {
      const { providerNumberId, eventId, phone, providerUserId, action, at } = preference;
      const sender = await this.senders.findByProviderNumber(
        WHATSAPP_CLOUD_PROVIDER,
        providerNumberId,
      );
      if (!sender) {
        this.logger.warn('Marketing preference for a number that is no sender here; ignored');
        return;
      }
      await this.inbound.recordMarketingPreference(sender.id, eventId, {
        person: { phone, providerUserId },
        action,
        at,
      });
    });
  }

  private async onReceipt(sender: MessagingSenderRecord, receipt: InboundReceipt): Promise<void> {
    // "sent" repeats what the send call already answered.
    if (receipt.status === 'sent') return;
    const failed = receipt.status === 'failed';
    const result = await this.inbound.recordReceipt({
      senderId: sender.id,
      eventId: `${receipt.messageId}:${receipt.status}`,
      providerMessageId: receipt.messageId,
      status: failed ? 'FAILED' : receipt.status === 'read' ? 'READ' : 'DELIVERED',
      errorCode: failed ? errorCodeForProviderCode(receipt.providerErrorCode) : null,
      person: { phone: receipt.recipientPhone, providerUserId: receipt.providerUserId },
    });
    if (result.kind === 'recorded') this.metrics.reported(result.written);
    if (result.kind === 'recorded' && result.arrival) {
      const { flowId, recipientUserId, channel } = result.arrival;
      await this.arrivals.arrived(flowId, recipientUserId, channel);
    }
  }

  private async onMessage(sender: MessagingSenderRecord, message: InboundMessage): Promise<void> {
    const person = { phone: message.phone, providerUserId: message.providerUserId };
    if (message.intent === 'stop') {
      const stop = await this.inbound.recordPreference(
        sender.id,
        message.messageId,
        person,
        'STOP',
      );
      if (stop.changed) await this.reply(sender, stop.phone, STOP_CONFIRMATION);
      return;
    }
    if (message.intent === 'start') {
      const start = await this.inbound.recordPreference(
        sender.id,
        message.messageId,
        person,
        'START',
      );
      if (start.changed) {
        await this.reply(sender, start.phone, START_CONFIRMATION);
        return;
      }
      // START from a person who never stopped is an ordinary message.
    }
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: REPLY_DAY_TIMEZONE }).format(
      this.clock.now(),
    );
    const { reply } = await this.inbound.recordMessage(sender.id, message.messageId, person, day);
    if (reply) await this.reply(sender, message.phone, AUTO_REPLY);
  }

  /** A reply that cannot be sent is dropped: the stored result must not depend on it. */
  private async reply(
    sender: MessagingSenderRecord,
    phone: string | null,
    text: string,
  ): Promise<void> {
    if (phone === null || sender.status !== 'ACTIVE') return;
    try {
      await this.cloud.client.sendText(this.cloud.open(sender), phone, text);
    } catch (err) {
      if (!(err instanceof ChannelAdapterError)) throw err;
      this.logger.warn(`Reply through sender ${sender.id} failed: ${err.code}`);
    }
  }
}
