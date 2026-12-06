/** The task queue the billing worker polls; every billing workflow is started on it. */
export const BILLING_TASK_QUEUE = 'billing-automation';

/**
 * Days an institute keeps working after its last subscription ended (cancelled or expired)
 * before billing suspends it. A free plan is to replace this grace later.
 */
export const SUBSCRIPTION_LAPSE_GRACE_DAYS = 30;

/** Daily schedule of `subscriptionLapseWorkflow`. */
export const SUBSCRIPTION_LAPSE_SCHEDULE_ID = 'billing-subscription-lapse-cron';

/** Every billing schedule and what it starts; the billing worker keeps each at this spec. */
export const BILLING_SCHEDULES = [
  { id: 'billing-renewal-cron', workflowType: 'subscriptionRenewalWorkflow', hour: 0, minute: 0 },
  { id: 'billing-trial-expiry-cron', workflowType: 'trialExpiryWorkflow', hour: 1, minute: 0 },
  { id: 'billing-overdue-cron', workflowType: 'overdueInvoiceCheckWorkflow', hour: 2, minute: 0 },
  {
    id: 'billing-upi-expiry-cron',
    workflowType: 'upiVerificationExpiryWorkflow',
    hour: 3,
    minute: 0,
  },
  // 03:30 UTC (09:00 in India), after the runs that end subscriptions.
  {
    id: SUBSCRIPTION_LAPSE_SCHEDULE_ID,
    workflowType: 'subscriptionLapseWorkflow',
    hour: 3,
    minute: 30,
  },
] as const;

/** Days a subscription may stay PAST_DUE before billing cancels it. */
export const PAST_DUE_GRACE_DAYS = 7;
/** A renewal invoice is issued this many days before the period ends. */
export const RENEWAL_LEAD_DAYS = 7;
/** An invoice is due this many days after it is issued. */
export const INVOICE_DUE_DAYS = 15;
/** GST on software services (SAC 998393), in percent. */
export const GST_RATE = 18;
export const GST_SAC_CODE = '998393';
/** Prefix of every invoice number. */
export const RESELLER_INVOICE_CODE = 'RVQ';
/** Days before billing suspends an institute that its admins are warned. */
export const SUSPENSION_WARNING_DAYS = 7;
