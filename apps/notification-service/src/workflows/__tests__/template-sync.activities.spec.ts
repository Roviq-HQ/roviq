import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type { TemplateSync } from '../../delivery/whatsapp/template-sync.ts';
import type {
  WebhookSubscription,
  WebhookSubscriptionOutcome,
} from '../../delivery/whatsapp/webhook-subscription.ts';
import { createTemplateSyncActivities } from '../template-sync.activities.ts';

const ACCOUNT = '1100000000000001';
const SYNCED = { created: 1, known: 2, refused: 0, pending: 1, noSender: false };

function subject(outcome: WebhookSubscriptionOutcome | undefined) {
  const order: string[] = [];
  const sync = createMock<TemplateSync>({
    sync: vi.fn(async () => {
      order.push('templates');
      return SYNCED;
    }),
  });
  const webhook =
    outcome === undefined
      ? null
      : createMock<WebhookSubscription>({
          ensure: vi.fn(async () => {
            order.push('webhook');
            return outcome;
          }),
        });
  return { order, sync, activities: createTemplateSyncActivities(sync, webhook) };
}

describe('syncWhatsAppTemplates', () => {
  it('should make sure of the webhook first and return what it came to', async () => {
    const outcome: WebhookSubscriptionOutcome = {
      app: { state: 'subscribed', code: null },
      account: { state: 'already_subscribed', code: null },
    };
    const { order, activities } = subject(outcome);

    expect(await activities.syncWhatsAppTemplates({ providerAccountId: ACCOUNT })).toEqual({
      pending: 1,
      webhook: outcome,
    });
    expect(order).toEqual(['webhook', 'templates']);
  });

  it('should still sync the templates when the subscription was refused', async () => {
    const outcome: WebhookSubscriptionOutcome = {
      app: { state: 'refused', code: 'PROVIDER_2200' },
      account: { state: 'unreachable', code: null },
    };
    const { sync, activities } = subject(outcome);

    expect(await activities.syncWhatsAppTemplates({ providerAccountId: ACCOUNT })).toEqual({
      pending: 1,
      webhook: outcome,
    });
    expect(sync.sync).toHaveBeenCalledWith(ACCOUNT);
  });

  it('should return no webhook outcome where no subscription is kept', async () => {
    const { activities } = subject(undefined);

    expect(await activities.syncWhatsAppTemplates({ providerAccountId: ACCOUNT })).toEqual({
      pending: 1,
      webhook: null,
    });
  });
});
