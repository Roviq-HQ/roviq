import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Post,
  Query,
  type RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { parseAccountEvents } from '../delivery/whatsapp/account-events';
import { parseMarketingPreferences } from '../delivery/whatsapp/marketing-preferences';
import { parseTemplateEvents } from '../delivery/whatsapp/template-events';
import { webhookChanges } from '../delivery/whatsapp/webhook-changes';
import { ignoredFieldLabels } from '../delivery/whatsapp/webhook-fields';
import { parseMessageBatches } from '../delivery/whatsapp/webhook-payload';
import { isSignedByProvider } from '../delivery/whatsapp/webhook-signature';
import { WhatsAppCloud } from '../delivery/whatsapp/whatsapp-cloud';
import { MessagingAccountEvents } from '../services/messaging-account-events.service';
import { WhatsAppWebhookService } from '../services/whatsapp-webhook.service';
import { NotificationMetrics } from '../telemetry/notification-metrics';

/**
 * The one address the WhatsApp provider calls. Each change is routed by its field; a field with no
 * handler is counted and answered 200, its value neither read, stored nor logged.
 * Nothing is read from a call until its signature over the raw body is verified.
 */
@Controller('webhooks/whatsapp')
export class WhatsAppWebhookController {
  constructor(
    private readonly cloud: WhatsAppCloud,
    private readonly webhook: WhatsAppWebhookService,
    private readonly accounts: MessagingAccountEvents,
    private readonly metrics: NotificationMetrics,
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
    // A database error propagates as 500, so the provider sends the events again.
    const changes = webhookChanges(body);
    for (const field of ignoredFieldLabels(changes)) this.metrics.webhookIgnored(field);
    // A restriction first: what follows must not go out through a blocked sender.
    await this.accounts.handle(parseAccountEvents(changes));
    await this.webhook.handle(parseMessageBatches(changes));
    await this.webhook.handleTemplateEvents(parseTemplateEvents(changes));
    await this.webhook.handlePreferences(parseMarketingPreferences(changes));
    return 'ok';
  }
}
