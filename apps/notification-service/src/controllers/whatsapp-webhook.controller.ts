import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Logger,
  NotFoundException,
  Post,
  Query,
  type RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { parseAccountEvents } from '../delivery/whatsapp/account-events.ts';
import {
  PREFERENCES_FIELD,
  parseMarketingPreferences,
} from '../delivery/whatsapp/marketing-preferences.ts';
import { parseTemplateEvents } from '../delivery/whatsapp/template-events.ts';
import { webhookChanges } from '../delivery/whatsapp/webhook-changes.ts';
import { ignoredFieldLabels, UNPARSED_LABEL } from '../delivery/whatsapp/webhook-fields.ts';
import { parseMessageBatches } from '../delivery/whatsapp/webhook-payload.ts';
import { isSignedByProvider } from '../delivery/whatsapp/webhook-signature.ts';
import { WhatsAppCloud } from '../delivery/whatsapp/whatsapp-cloud.ts';
import { Clock } from '../delivery/whatsapp/whatsapp-route.ts';
import { eachSettled } from '../services/each-settled.ts';
import { MessagingAccountEvents } from '../services/messaging-account-events.service.ts';
import { WhatsAppWebhookService } from '../services/whatsapp-webhook.service.ts';
import { NotificationMetrics } from '../telemetry/notification-metrics.ts';

/**
 * The one address the WhatsApp provider calls. Each change is routed by its field; a field with no
 * handler is counted and answered 200, its value neither read, stored nor logged.
 * Nothing is read from a call until its signature over the raw body is verified.
 */
@Controller('webhooks/whatsapp')
export class WhatsAppWebhookController {
  private readonly logger = new Logger(WhatsAppWebhookController.name);

  constructor(
    private readonly cloud: WhatsAppCloud,
    private readonly webhook: WhatsAppWebhookService,
    private readonly accounts: MessagingAccountEvents,
    private readonly metrics: NotificationMetrics,
    private readonly clock: Clock,
  ) {}

  /** The provider's one-time check when the address is registered: echo its challenge. */
  @Get()
  verify(
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') token?: string,
    @Query('hub.challenge') challenge?: string,
  ): string {
    if (!this.cloud.enabled) throw new NotFoundException();
    if (mode !== 'subscribe' || token !== this.cloud.verifyToken || !challenge) {
      throw new ForbiddenException();
    }
    return challenge;
  }

  @Post()
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature?: string,
  ): Promise<string> {
    if (!this.cloud.enabled) throw new NotFoundException();
    if (!req.rawBody || !isSignedByProvider(req.rawBody, signature, this.cloud.appSecret)) {
      throw new UnauthorizedException();
    }
    let body: unknown;
    try {
      body = JSON.parse(req.rawBody.toString('utf8'));
    } catch {
      return 'ignored';
    }
    const changes = webhookChanges(body, this.clock.now());
    for (const field of ignoredFieldLabels(changes)) this.metrics.webhookIgnored(field);
    const account = parseAccountEvents(changes);
    const marketing = parseMarketingPreferences(changes);
    for (const field of account.unparsed) this.unparsed(field);
    for (let n = 0; n < marketing.unparsed; n += 1) this.unparsed(PREFERENCES_FIELD);
    try {
      await eachSettled(
        [
          // A restriction first: what follows must not go out through a blocked sender.
          () => this.accounts.handle(account.events),
          () => this.webhook.handle(parseMessageBatches(changes)),
          () => this.webhook.handleTemplateEvents(parseTemplateEvents(changes)),
          () => this.webhook.handlePreferences(marketing.preferences),
        ],
        (step) => step(),
      );
    } catch (err) {
      if (err instanceof AggregateError) {
        for (const each of err.errors) this.logger.error({ err: each }, 'A webhook change failed');
      }
      // Answers 500, so the provider sends the call again; what was handled is not handled twice.
      throw err;
    }
    return 'ok';
  }

  /** A field that is handled, in a form that is not: its name only, its value may be about a person. */
  private unparsed(field: string): void {
    this.metrics.webhookIgnored(UNPARSED_LABEL);
    this.logger.warn(`Webhook field ${field} came in a form that could not be read`);
  }
}
