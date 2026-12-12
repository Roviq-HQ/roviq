import { Logger } from '@nestjs/common';
import type { MessagingSenderRepository } from '../../repositories/messaging-sender.repository.ts';
import type { MessagingSenderRecord } from '../../repositories/types.ts';
import type {
  SubscriptionFailure,
  WhatsAppSubscriptionClient,
} from './webhook-subscription.client.ts';
import type { CloudSender } from './whatsapp-cloud.client.ts';

/** What one half of the subscription came to. */
export type SubscriptionState =
  | 'subscribed'
  | 'already_subscribed'
  /** No public address is configured, or the account has no live sender: nothing was asked. */
  | 'not_configured'
  | 'refused'
  | 'unreachable';

export interface SubscriptionOutcome {
  state: SubscriptionState;
  /** The provider's error code of a refusal, as `PROVIDER_<n>` or `HTTP_<status>`. */
  code: string | null;
}

export interface WebhookSubscriptionOutcome {
  /** The app's subscription: address, verify token and fields. */
  app: SubscriptionOutcome;
  /** The app subscribed to the sender's account. */
  account: SubscriptionOutcome;
}

export interface WebhookSubscriptionSettings {
  /** The public `https` address of the webhook; undefined switches the whole step off. */
  publicUrl: string | undefined;
  /** The app's id when configured; otherwise it is read from the sender's number. */
  appId: string | undefined;
  appSecret: string;
  verifyToken: string;
  fields: readonly string[];
}

const state = (s: SubscriptionState, code: string | null = null): SubscriptionOutcome => ({
  state: s,
  code,
});

const failed = (failure: SubscriptionFailure): SubscriptionOutcome =>
  failure.kind === 'refused' ? state('refused', failure.code) : state('unreachable');

const NOT_CONFIGURED: WebhookSubscriptionOutcome = {
  app: state('not_configured'),
  account: state('not_configured'),
};

function sameFields(held: readonly string[], wanted: readonly string[]): boolean {
  return held.length === wanted.length && [...held].sort().join() === [...wanted].sort().join();
}

/**
 * Keeps the provider's webhook subscription as the service needs it (#682): the app's
 * subscription names the public address and exactly the handled fields, and the app is
 * subscribed to the sender's account. Reads first and writes only on a difference. Never throws:
 * a registration or a template sync must not depend on it.
 */
export class WebhookSubscription {
  private readonly logger = new Logger(WebhookSubscription.name);

  constructor(
    private readonly senders: MessagingSenderRepository,
    private readonly open: (sender: MessagingSenderRecord) => CloudSender,
    private readonly client: WhatsAppSubscriptionClient,
    private readonly settings: WebhookSubscriptionSettings,
  ) {}

  async ensure(providerAccountId: string): Promise<WebhookSubscriptionOutcome> {
    if (this.settings.publicUrl === undefined) return NOT_CONFIGURED;
    let outcome: WebhookSubscriptionOutcome;
    try {
      const sender = await this.senders.findForAccount(providerAccountId);
      if (sender === null) return NOT_CONFIGURED;
      outcome = await this.ensureFor(providerAccountId, this.settings.publicUrl, this.open(sender));
    } catch {
      // The error may quote a request: only the fact is kept.
      outcome = { app: state('unreachable'), account: state('unreachable') };
    }
    this.logger.log(
      `WhatsApp webhook subscription: app ${describe(outcome.app)}, account ${describe(outcome.account)}`,
    );
    return outcome;
  }

  private async ensureFor(
    providerAccountId: string,
    publicUrl: string,
    sender: CloudSender,
  ): Promise<WebhookSubscriptionOutcome> {
    let appId = this.settings.appId ?? null;
    if (appId === null) {
      const found = await this.client.appOfNumber(sender.providerNumberId, sender.accessToken);
      if (found.kind !== 'ok') return { app: failed(found), account: failed(found) };
      appId = found.appId;
    }
    const app =
      appId === null ? state('refused', 'APP_UNKNOWN') : await this.ensureApp(appId, publicUrl);
    const account = await this.ensureAccount(providerAccountId, appId, sender.accessToken);
    return { app, account };
  }

  private async ensureApp(appId: string, callbackUrl: string): Promise<SubscriptionOutcome> {
    const appToken = `${appId}|${this.settings.appSecret}`;
    const held = await this.client.appSubscription(appId, appToken);
    if (
      held.kind === 'ok' &&
      held.subscription !== null &&
      held.subscription.active &&
      held.subscription.callbackUrl === callbackUrl &&
      sameFields(held.subscription.fields, this.settings.fields)
    ) {
      return state('already_subscribed');
    }
    if (held.kind === 'unreachable') return state('unreachable');
    // A refused read is not the end: the write below is the documented call and says why.
    const written = await this.client.subscribeApp(appId, appToken, {
      callbackUrl,
      verifyToken: this.settings.verifyToken,
      fields: this.settings.fields,
    });
    return written.kind === 'ok' ? state('subscribed') : failed(written);
  }

  private async ensureAccount(
    providerAccountId: string,
    appId: string | null,
    accessToken: string,
  ): Promise<SubscriptionOutcome> {
    const apps = await this.client.accountApps(providerAccountId, accessToken);
    if (apps.kind === 'unreachable') return state('unreachable');
    if (apps.kind === 'ok' && appId !== null && apps.appIds.includes(appId)) {
      return state('already_subscribed');
    }
    const written = await this.client.subscribeAccount(providerAccountId, accessToken);
    return written.kind === 'ok' ? state('subscribed') : failed(written);
  }
}

function describe(outcome: SubscriptionOutcome): string {
  return outcome.code === null ? outcome.state : `${outcome.state} ${outcome.code}`;
}
