// Single source of truth for every NATS subject the application emits or
// subscribes to. Top-level keys mirror STREAMS — the coverage check
// (`stream.config.spec.ts`) walks both and asserts they line up.
//
// The `EventPattern` union type is the only thing `EventBusService.emit`
// accepts, so a typo produces a compile error instead of a silent
// "no stream matches subject" at runtime.
//
// `NOTIFICATION` subjects live here (rather than in `@roviq/notifications`
// where they used to) so the registry has zero cross-lib dependencies;
// `@roviq/notifications` re-exports `NOTIFICATION_SUBJECTS` from here for
// backwards compatibility with notification-service listeners.

const NOTIFICATION = {
  APPROVAL_REQUESTED: 'NOTIFICATION.approval.requested',
  APPROVAL_RESOLVED: 'NOTIFICATION.approval.resolved',
  ATTENDANCE_ABSENT: 'NOTIFICATION.attendance.absent',
  AUTH_SECURITY: 'NOTIFICATION.auth.security',
  // Emitted by notification-service's canary schedule: send one test message on a channel (ROV-329).
  CANARY_REQUESTED: 'NOTIFICATION.canary.requested',
  FEE_OVERDUE: 'NOTIFICATION.fee.overdue',
  FEE_REMINDER: 'NOTIFICATION.fee.reminder',
  // Emitted by notification-service after it stores a new in-app notification; carries no text.
  INAPP_CREATED: 'NOTIFICATION.inapp.created',
  // Emitted by the gateway when the recipient reads or archives an in-app notification of a flow.
  INAPP_SEEN: 'NOTIFICATION.inapp.seen',
  LEAVE_DECIDED: 'NOTIFICATION.leave.decided',
  // Emitted by notification-service when the provider took a sender's messages and reported nothing on them (#689).
  MESSAGING_DELIVERIES_UNCONFIRMED: 'NOTIFICATION.messaging_deliveries.unconfirmed',
  // Emitted by notification-service when a sender reaches a level of its daily limit (ROV-331).
  MESSAGING_SENDER_USAGE_REACHED: 'NOTIFICATION.messaging_sender.usage_reached',
  // Emitted by the gateway after a reseller is deleted, once per institute that moved to Roviq (ROV-294).
  RESELLER_DELETED: 'NOTIFICATION.reseller.deleted',
  // Emitted by the gateway when a placement takes a section to its optimal strength (ROV-351).
  SECTION_CAPACITY_WARNING: 'NOTIFICATION.section.capacity_warning',
  // Emitted by the gateway when the recipient's device reports that it showed a push.
  PUSH_ACKNOWLEDGED: 'NOTIFICATION.push.acknowledged',
  USER_CREATED: 'NOTIFICATION.user.created',
  USER_UPDATED: 'NOTIFICATION.user.updated',
  // Emitted by the gateway when a WhatsApp sender is registered, its token rotated, or a platform
  // admin asks: bring the sender's provider account's templates in line with the code (ROV-333).
  WHATSAPP_TEMPLATES_SYNC_REQUESTED: 'NOTIFICATION.whatsapp_templates.sync_requested',
} as const;

export const EVENT_PATTERNS = {
  ACADEMIC_YEAR: {
    activated: 'ACADEMIC_YEAR.activated',
    archived: 'ACADEMIC_YEAR.archived',
    created: 'ACADEMIC_YEAR.created',
    deleted: 'ACADEMIC_YEAR.deleted',
    updated: 'ACADEMIC_YEAR.updated',
  },
  APPLICATION: {
    status_changed: 'APPLICATION.status_changed',
  },
  ATTENDANCE_ENTRY: {
    marked: 'ATTENDANCE_ENTRY.marked',
    past_day_edited: 'ATTENDANCE_ENTRY.past_day_edited',
  },
  ATTENDANCE_SESSION: {
    bulk_marked: 'ATTENDANCE_SESSION.bulk_marked',
    deleted: 'ATTENDANCE_SESSION.deleted',
    opened: 'ATTENDANCE_SESSION.opened',
    overridden: 'ATTENDANCE_SESSION.overridden',
    past_day_bulk_edited: 'ATTENDANCE_SESSION.past_day_bulk_edited',
  },
  AUDIT: {
    log: 'AUDIT.log',
  },
  BILLING: {
    invoice: {
      generated: 'BILLING.invoice.generated',
      paid: 'BILLING.invoice.paid',
    },
    payment: {
      refunded: 'BILLING.payment.refunded',
      // Aggregate behind the GraphQL `myPaymentStatusChanged` /
      // `resellerPaymentStatusChanged` subscriptions: PaymentService emits it
      // alongside every specific payment event.
      status_changed: 'BILLING.payment.status_changed',
      succeeded: 'BILLING.payment.succeeded',
      upi_p2p_rejected: 'BILLING.payment.upi_p2p_rejected',
      upi_p2p_submitted: 'BILLING.payment.upi_p2p_submitted',
      upi_p2p_verified: 'BILLING.payment.upi_p2p_verified',
    },
    plan: {
      archived: 'BILLING.plan.archived',
      created: 'BILLING.plan.created',
      deleted: 'BILLING.plan.deleted',
      // One per institute subscribed to a plan whose entitlements an update changed.
      entitlements_changed: 'BILLING.plan.entitlements_changed',
      restored: 'BILLING.plan.restored',
      updated: 'BILLING.plan.updated',
    },
    subscription: {
      activated: 'BILLING.subscription.activated',
      cancelled: 'BILLING.subscription.cancelled',
      created: 'BILLING.subscription.created',
      expired: 'BILLING.subscription.expired',
      paused: 'BILLING.subscription.paused',
      plan_changed: 'BILLING.subscription.plan_changed',
      resumed: 'BILLING.subscription.resumed',
      // Aggregate subject for the `mySubscriptionStatusChanged` /
      // `resellerSubscriptionChanged` GraphQL subscriptions. Same orphan
      // status as `payment.status_changed` above.
      status_changed: 'BILLING.subscription.status_changed',
      // The institute's last subscription ended and billing will suspend it at `suspendsAt`.
      suspension_scheduled: 'BILLING.subscription.suspension_scheduled',
    },
    webhook: {
      cashfree: 'BILLING.webhook.cashfree',
      razorpay: 'BILLING.webhook.razorpay',
    },
  },
  BOT: {
    api_key_rotated: 'BOT.api_key_rotated',
    created: 'BOT.created',
    deleted: 'BOT.deleted',
    updated: 'BOT.updated',
  },
  CERTIFICATE: {
    generated: 'CERTIFICATE.generated',
  },
  CONSENT: {
    given: 'CONSENT.given',
    withdrawn: 'CONSENT.withdrawn',
  },
  DATA_ERASURE: {
    completed: 'DATA_ERASURE.completed',
    failed: 'DATA_ERASURE.failed',
  },
  ENQUIRY: {
    created: 'ENQUIRY.created',
  },
  EXPORT: {
    completed: 'EXPORT.completed',
    failed: 'EXPORT.failed',
    requested: 'EXPORT.requested',
  },
  FILE: {
    quarantined: 'FILE.quarantined',
  },
  GROUP: {
    membership_resolved: 'GROUP.membership_resolved',
    rules_updated: 'GROUP.rules_updated',
  },
  GUARDIAN: {
    linked: 'GUARDIAN.linked',
    unlinked: 'GUARDIAN.unlinked',
  },
  HOLIDAY: {
    created: 'HOLIDAY.created',
    deleted: 'HOLIDAY.deleted',
    updated: 'HOLIDAY.updated',
  },
  IMPERSONATION: {
    session_ended: 'IMPERSONATION.session_ended',
    session_started: 'IMPERSONATION.session_started',
  },
  INSTITUTE: {
    activated: 'INSTITUTE.activated',
    approval_requested: 'INSTITUTE.approval_requested',
    approved: 'INSTITUTE.approved',
    branding_updated: 'INSTITUTE.branding_updated',
    config_updated: 'INSTITUTE.config_updated',
    created: 'INSTITUTE.created',
    deactivated: 'INSTITUTE.deactivated',
    deleted: 'INSTITUTE.deleted',
    group_assigned: 'INSTITUTE.group_assigned',
    group_removed: 'INSTITUTE.group_removed',
    rejected: 'INSTITUTE.rejected',
    reseller_reassigned: 'INSTITUTE.reseller_reassigned',
    restored: 'INSTITUTE.restored',
    setup_completed: 'INSTITUTE.setup_completed',
    setup_progress: 'INSTITUTE.setup_progress',
    setup_retry_triggered: 'INSTITUTE.setup_retry_triggered',
    status_changed: 'INSTITUTE.status_changed',
    suspended: 'INSTITUTE.suspended',
    updated: 'INSTITUTE.updated',
    group: {
      activated: 'INSTITUTE.group.activated',
      created: 'INSTITUTE.group.created',
      deactivated: 'INSTITUTE.group.deactivated',
      deleted: 'INSTITUTE.group.deleted',
      institute_added: 'INSTITUTE.group.institute_added',
      institute_removed: 'INSTITUTE.group.institute_removed',
      member_added: 'INSTITUTE.group.member_added',
      member_removed: 'INSTITUTE.group.member_removed',
      suspended: 'INSTITUTE.group.suspended',
      updated: 'INSTITUTE.group.updated',
    },
  },
  LEAVE: {
    applied: 'LEAVE.applied',
    approved: 'LEAVE.approved',
    cancelled: 'LEAVE.cancelled',
    deleted: 'LEAVE.deleted',
    rejected: 'LEAVE.rejected',
    updated: 'LEAVE.updated',
  },
  NOTIFICATION,
  RESELLER: {
    created: 'RESELLER.created',
    status_changed: 'RESELLER.status_changed',
    tier_changed: 'RESELLER.tier_changed',
    updated: 'RESELLER.updated',
  },
  SECTION: {
    capacity_warning: 'SECTION.capacity_warning',
    created: 'SECTION.created',
    deleted: 'SECTION.deleted',
    teacher_assigned: 'SECTION.teacher_assigned',
    updated: 'SECTION.updated',
  },
  STAFF: {
    joined: 'STAFF.joined',
    left: 'STAFF.left',
  },
  STANDARD: {
    created: 'STANDARD.created',
    deleted: 'STANDARD.deleted',
    updated: 'STANDARD.updated',
  },
  STUDENT: {
    admitted: 'STUDENT.admitted',
    enrolled: 'STUDENT.enrolled',
    left: 'STUDENT.left',
    promoted: 'STUDENT.promoted',
    removed_from_year: 'STUDENT.removed_from_year',
    section_changed: 'STUDENT.section_changed',
    // Historical camelCase key — kept for wire compatibility with already-
    // deployed subscribers. New subjects under STUDENT use snake_case.
    statusChanged: 'STUDENT.statusChanged',
    updated: 'STUDENT.updated',
  },
  SUBJECT: {
    assigned_to_section: 'SUBJECT.assigned_to_section',
    assigned_to_standard: 'SUBJECT.assigned_to_standard',
    created: 'SUBJECT.created',
    deleted: 'SUBJECT.deleted',
    removed_from_section: 'SUBJECT.removed_from_section',
    removed_from_standard: 'SUBJECT.removed_from_standard',
    updated: 'SUBJECT.updated',
  },
  TC: {
    issued: 'TC.issued',
  },
  TIMETABLE: {
    activated: 'TIMETABLE.activated',
    archived: 'TIMETABLE.archived',
    created: 'TIMETABLE.created',
    day_overridden: 'TIMETABLE.day_overridden',
    deactivated: 'TIMETABLE.deactivated',
    deleted: 'TIMETABLE.deleted',
    entry_assigned: 'TIMETABLE.entry_assigned',
    entry_cleared: 'TIMETABLE.entry_cleared',
    override_cleared: 'TIMETABLE.override_cleared',
    period_added: 'TIMETABLE.period_added',
    period_removed: 'TIMETABLE.period_removed',
    restored: 'TIMETABLE.restored',
    section_added: 'TIMETABLE.section_added',
    section_removed: 'TIMETABLE.section_removed',
    updated: 'TIMETABLE.updated',
  },
  USER: {
    admission_created: 'USER.admission_created',
  },
} as const;

type LeafValues<T> = T extends string
  ? T
  : T extends Record<string, unknown>
    ? { [K in keyof T]: LeafValues<T[K]> }[keyof T]
    : never;

export type EventPattern = LeafValues<typeof EVENT_PATTERNS>;

// Flat list of every subject — useful for coverage tests so they don't
// have to reimplement the recursive walk.
export function flattenEventPatterns(node: unknown = EVENT_PATTERNS, out: string[] = []): string[] {
  if (typeof node === 'string') {
    out.push(node);
    return out;
  }
  if (node && typeof node === 'object') {
    for (const value of Object.values(node)) {
      flattenEventPatterns(value, out);
    }
  }
  return out;
}
