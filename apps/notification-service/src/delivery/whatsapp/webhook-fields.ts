import { ACCOUNT_FIELDS } from './account-events.ts';
import { PREFERENCES_FIELD } from './marketing-preferences.ts';
import { TEMPLATE_FIELDS } from './template-events.ts';
import type { WebhookChange } from './webhook-changes.ts';

export const MESSAGES_FIELD = 'messages';

/**
 * The fields the provider is asked to send, each with a schema and a handler. The same list is in
 * `docs/deployment.md` → "WhatsApp alerts" (a unit test keeps them equal).
 */
export const SUBSCRIBED_WEBHOOK_FIELDS: readonly string[] = [
  MESSAGES_FIELD,
  ...TEMPLATE_FIELDS,
  ...ACCOUNT_FIELDS,
  PREFERENCES_FIELD,
];

/**
 * Fields the provider offers that nothing here uses. Named so that a subscription to one shows in
 * the metric by name; a field added by the provider since is counted as `other`.
 */
export const UNUSED_WEBHOOK_FIELDS = [
  'account_settings_update',
  'automatic_events',
  'business_username_updates',
  'calls',
  'flows',
  'group_lifecycle_update',
  'group_participants_update',
  'group_settings_update',
  'group_status_update',
  'history',
  'message_echoes',
  'messaging_handovers',
  'partner_solutions',
  'payment_configuration_update',
  'payment_events',
  'smb_app_state_sync',
  'smb_message_echoes',
  'standby',
  'tracking_events',
] as const;

const OTHER = 'other';
/** The metric label of a handled field whose value could not be read. */
export const UNPARSED_LABEL = 'unparsed';

/** The metric label of each change nothing handles; its value is not read. */
export function ignoredFieldLabels(changes: readonly WebhookChange[]): string[] {
  return changes.flatMap(({ field }) => {
    if (field !== null && SUBSCRIBED_WEBHOOK_FIELDS.includes(field)) return [];
    return [UNUSED_WEBHOOK_FIELDS.find((known) => known === field) ?? OTHER];
  });
}
