import { ApplicationFailure } from '@temporalio/activity';
import { ChannelAdapterError } from '../delivery/adapters/channel-adapter.ts';
import { TemplatePortalUrlError } from '../delivery/whatsapp/template-submission.ts';
import { type TemplateSync, TemplateSyncPausedError } from '../delivery/whatsapp/template-sync.ts';
import type { WebhookSubscription } from '../delivery/whatsapp/webhook-subscription.ts';
import type { TemplateSyncInput, TemplateSyncOutcome } from './notification-workflow.types.ts';

/**
 * The template sync as a Temporal activity. Errors keep a stable type so the workflow's retry
 * rules can tell "fix the configuration" from "try again later"; no message holds a token.
 */
export function createTemplateSyncActivities(
  sync: TemplateSync | null,
  webhook: WebhookSubscription | null,
) {
  return {
    async syncWhatsAppTemplates(input: TemplateSyncInput): Promise<TemplateSyncOutcome> {
      if (sync === null) {
        throw ApplicationFailure.nonRetryable('The WhatsApp provider is not configured here');
      }
      // First, and never in the way: without the subscription no template verdict arrives.
      const subscription = webhook === null ? null : await webhook.ensure(input.providerAccountId);
      try {
        const { pending } = await sync.sync(input.providerAccountId);
        return { pending, webhook: subscription };
      } catch (err) {
        if (err instanceof TemplatePortalUrlError) {
          throw ApplicationFailure.nonRetryable(err.message, 'TemplatePortalUrlError');
        }
        if (err instanceof TemplateSyncPausedError) {
          throw ApplicationFailure.create({
            message: err.message,
            type: 'TemplateSyncPaused',
            nextRetryDelay: Math.max(1_000, err.retryAt.getTime() - Date.now()),
          });
        }
        if (err instanceof ChannelAdapterError) {
          throw ApplicationFailure.create({
            message: `${err.code}: ${err.message}`,
            type: err.code,
            nonRetryable: err.code === 'WA_PERMISSION_MISSING',
            ...(err.retryAfterMs !== null ? { nextRetryDelay: err.retryAfterMs } : {}),
          });
        }
        throw err;
      }
    },
  };
}
