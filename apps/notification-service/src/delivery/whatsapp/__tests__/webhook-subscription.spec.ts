import { createMock } from '@roviq/testing';
import { describe, expect, it } from 'vitest';
import type { MessagingSenderRepository } from '../../../repositories/messaging-sender.repository.ts';
import type { MessagingSenderRecord } from '../../../repositories/types.ts';
import { SUBSCRIBED_WEBHOOK_FIELDS } from '../webhook-fields.ts';
import { WhatsAppSubscriptionClient } from '../webhook-subscription.client.ts';
import { WebhookSubscription } from '../webhook-subscription.ts';

const BASE = 'https://provider.example.test/v1';
const PUBLIC_URL = 'https://api.example.test/webhooks/whatsapp';
const ACCOUNT = '1100000000000001';
const NUMBER = '2200000000000002';
const APP = '3300000000000003';
const TOKEN = 'sender-token-that-must-stay-out-of-addresses';
const APP_SECRET = 'app-secret-that-must-stay-out-of-addresses';
const VERIFY_TOKEN = 'verify-token-that-must-stay-out-of-addresses';

interface Call {
  method: string;
  url: string;
  authorization: string | null;
  form: Record<string, string> | null;
}

type Reply = { status: number; body: unknown } | 'network-error';

/** The provider at the HTTP boundary: answers by method and path, and records every call. */
function provider(replies: Record<string, Reply>) {
  const calls: Call[] = [];
  const request: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = init?.body;
    calls.push({
      method,
      url,
      authorization: headers.get('authorization'),
      form: body instanceof URLSearchParams ? Object.fromEntries(body) : null,
    });
    const reply = replies[`${method} ${new URL(url).pathname.replace('/v1', '')}`];
    if (reply === undefined) throw new Error(`no reply stubbed for ${method} ${url}`);
    if (reply === 'network-error') throw new TypeError(`fetch failed: ${url}`);
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  };
  return { calls, request };
}

const health = {
  status: 200,
  body: {
    health_status: {
      entities: [
        { entity_type: 'PHONE_NUMBER', id: NUMBER },
        { entity_type: 'WABA', id: ACCOUNT },
        { entity_type: 'APP', id: APP },
      ],
    },
  },
};
const subscriptionHeld = (over: Record<string, unknown> = {}) => ({
  status: 200,
  body: {
    data: [
      { object: 'page', callback_url: 'https://other.example.test', active: true, fields: [] },
      {
        object: 'whatsapp_business_account',
        callback_url: PUBLIC_URL,
        active: true,
        fields: SUBSCRIBED_WEBHOOK_FIELDS.map((name) => ({ name, version: 'v1' })),
        ...over,
      },
    ],
  },
});
const appsOfAccount = (ids: string[]) => ({
  status: 200,
  body: { data: ids.map((id) => ({ whatsapp_business_api_data: { id, name: 'app' } })) },
});
const ok = { status: 200, body: { success: true } };
const refusal = (code: number, status = 400) => ({ status, body: { error: { code } } });

const sender = { id: 'sender-1', providerNumberId: NUMBER, providerAccountId: ACCOUNT };

function subject(
  replies: Record<string, Reply>,
  settings: { publicUrl?: string; appId?: string } = { publicUrl: PUBLIC_URL },
  found: typeof sender | null = sender,
) {
  const { calls, request } = provider(replies);
  const senders = createMock<MessagingSenderRepository>({
    findForAccount: async () => found as MessagingSenderRecord | null,
  });
  const subscription = new WebhookSubscription(
    senders,
    () => ({ providerNumberId: NUMBER, accessToken: TOKEN }),
    new WhatsAppSubscriptionClient(BASE, request),
    {
      publicUrl: settings.publicUrl,
      appId: settings.appId,
      appSecret: APP_SECRET,
      verifyToken: VERIFY_TOKEN,
      fields: SUBSCRIBED_WEBHOOK_FIELDS,
    },
  );
  return { calls, subscription };
}

const done = (state: string, code: string | null = null) => ({ state, code });
const writes = (calls: Call[]) => calls.filter((c) => c.method === 'POST');

describe('WebhookSubscription', () => {
  it('should only read when the subscription is already right', async () => {
    const { calls, subscription } = subject({
      [`GET /${NUMBER}`]: health,
      [`GET /${APP}/subscriptions`]: subscriptionHeld(),
      [`GET /${ACCOUNT}/subscribed_apps`]: appsOfAccount([APP]),
    });

    expect(await subscription.ensure(ACCOUNT)).toEqual({
      app: done('already_subscribed'),
      account: done('already_subscribed'),
    });
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET', 'GET']);
  });

  it.each([
    ['another address', { callback_url: 'https://old.example.test/webhooks/whatsapp' }],
    ['an inactive subscription', { active: false }],
    ['a missing field', { fields: SUBSCRIBED_WEBHOOK_FIELDS.slice(1) }],
    ['an extra field', { fields: [...SUBSCRIBED_WEBHOOK_FIELDS, 'calls'] }],
  ])('should write the subscription once for %s', async (_case, over) => {
    const { calls, subscription } = subject({
      [`GET /${NUMBER}`]: health,
      [`GET /${APP}/subscriptions`]: subscriptionHeld(over),
      [`POST /${APP}/subscriptions`]: ok,
      [`GET /${ACCOUNT}/subscribed_apps`]: appsOfAccount([APP]),
    });

    expect(await subscription.ensure(ACCOUNT)).toEqual({
      app: done('subscribed'),
      account: done('already_subscribed'),
    });
    expect(writes(calls).map((c) => c.form)).toEqual([
      {
        object: 'whatsapp_business_account',
        callback_url: PUBLIC_URL,
        verify_token: VERIFY_TOKEN,
        fields: SUBSCRIBED_WEBHOOK_FIELDS.join(','),
        access_token: `${APP}|${APP_SECRET}`,
      },
    ]);
  });

  it('should subscribe an app that has no subscription and an account that lacks the app', async () => {
    const { calls, subscription } = subject({
      [`GET /${NUMBER}`]: health,
      [`GET /${APP}/subscriptions`]: { status: 200, body: { data: [] } },
      [`POST /${APP}/subscriptions`]: ok,
      [`GET /${ACCOUNT}/subscribed_apps`]: appsOfAccount(['9900000000000009']),
      [`POST /${ACCOUNT}/subscribed_apps`]: ok,
    });

    expect(await subscription.ensure(ACCOUNT)).toEqual({
      app: done('subscribed'),
      account: done('subscribed'),
    });
    expect(writes(calls).map((c) => new URL(c.url).pathname)).toEqual([
      `/v1/${APP}/subscriptions`,
      `/v1/${ACCOUNT}/subscribed_apps`,
    ]);
  });

  it('should use the configured app id without asking the number for it', async () => {
    const { calls, subscription } = subject(
      {
        [`GET /${APP}/subscriptions`]: subscriptionHeld(),
        [`GET /${ACCOUNT}/subscribed_apps`]: appsOfAccount([APP]),
      },
      { publicUrl: PUBLIC_URL, appId: APP },
    );

    await subscription.ensure(ACCOUNT);

    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
      `/v1/${APP}/subscriptions`,
      `/v1/${ACCOUNT}/subscribed_apps`,
    ]);
  });

  it('should still try the write when the provider refuses to show the subscription', async () => {
    const { subscription } = subject({
      [`GET /${NUMBER}`]: health,
      [`GET /${APP}/subscriptions`]: refusal(200, 403),
      [`POST /${APP}/subscriptions`]: ok,
      [`GET /${ACCOUNT}/subscribed_apps`]: appsOfAccount([APP]),
    });

    expect((await subscription.ensure(ACCOUNT)).app).toEqual(done('subscribed'));
  });

  it('should report a refused write with the provider code and go on to the account', async () => {
    const { subscription } = subject({
      [`GET /${NUMBER}`]: health,
      [`GET /${APP}/subscriptions`]: { status: 200, body: { data: [] } },
      [`POST /${APP}/subscriptions`]: refusal(2200),
      [`GET /${ACCOUNT}/subscribed_apps`]: appsOfAccount([]),
      [`POST /${ACCOUNT}/subscribed_apps`]: refusal(200, 403),
    });

    expect(await subscription.ensure(ACCOUNT)).toEqual({
      app: done('refused', 'PROVIDER_2200'),
      account: done('refused', 'PROVIDER_200'),
    });
  });

  it('should report an unreachable provider without throwing', async () => {
    const { subscription } = subject({
      [`GET /${NUMBER}`]: 'network-error',
    });

    expect(await subscription.ensure(ACCOUNT)).toEqual({
      app: done('unreachable'),
      account: done('unreachable'),
    });
  });

  it('should report a number whose health report names no app', async () => {
    const { subscription } = subject({
      [`GET /${NUMBER}`]: { status: 200, body: { health_status: { entities: [] } } },
      [`GET /${ACCOUNT}/subscribed_apps`]: appsOfAccount([]),
      [`POST /${ACCOUNT}/subscribed_apps`]: ok,
    });

    expect(await subscription.ensure(ACCOUNT)).toEqual({
      app: done('refused', 'APP_UNKNOWN'),
      account: done('subscribed'),
    });
  });

  it('should call nobody without a public address', async () => {
    const { calls, subscription } = subject({}, {});

    expect(await subscription.ensure(ACCOUNT)).toEqual({
      app: done('not_configured'),
      account: done('not_configured'),
    });
    expect(calls).toEqual([]);
  });

  it('should call nobody for an account without a live sender', async () => {
    const { calls, subscription } = subject({}, { publicUrl: PUBLIC_URL }, null);

    expect((await subscription.ensure(ACCOUNT)).app).toEqual(done('not_configured'));
    expect(calls).toEqual([]);
  });

  it('should keep every credential out of the addresses it calls', async () => {
    const { calls, subscription } = subject({
      [`GET /${NUMBER}`]: health,
      [`GET /${APP}/subscriptions`]: { status: 200, body: { data: [] } },
      [`POST /${APP}/subscriptions`]: ok,
      [`GET /${ACCOUNT}/subscribed_apps`]: appsOfAccount([]),
      [`POST /${ACCOUNT}/subscribed_apps`]: ok,
    });

    await subscription.ensure(ACCOUNT);

    expect(calls).toHaveLength(5);
    for (const call of calls) {
      expect(call.url).not.toContain(TOKEN);
      expect(call.url).not.toContain(APP_SECRET);
      expect(call.url).not.toContain(VERIFY_TOKEN);
      expect(call.url.startsWith(`${BASE}/`)).toBe(true);
    }
    // The sender's token authorises the account and the number; the app's own token the app.
    expect(calls.map((c) => c.authorization)).toEqual([
      `Bearer ${TOKEN}`,
      `Bearer ${APP}|${APP_SECRET}`,
      null,
      `Bearer ${TOKEN}`,
      `Bearer ${TOKEN}`,
    ]);
  });
});
