/** The task queue the billing worker polls; every billing workflow is started on it. */
export const BILLING_TASK_QUEUE = 'billing-automation';

/**
 * Days an institute keeps working after its last subscription ended (cancelled or expired)
 * before billing suspends it. A free plan is to replace this grace later.
 */
export const SUBSCRIPTION_LAPSE_GRACE_DAYS = 30;

/** Daily schedule of `subscriptionLapseWorkflow`. */
export const SUBSCRIPTION_LAPSE_SCHEDULE_ID = 'billing-subscription-lapse-cron';
