import type { StreamConfig } from '../interfaces/jetstream.options.ts';

export const STREAMS: Record<string, StreamConfig> = {
  INSTITUTE: {
    name: 'INSTITUTE',
    subjects: ['INSTITUTE.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  ADMIN: {
    name: 'ADMIN',
    subjects: ['ADMIN.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  NOTIFICATION: {
    name: 'NOTIFICATION',
    subjects: ['NOTIFICATION.>'],
    // `interest` (not `workqueue`): workqueue retention rejects overlapping
    // consumer filters and crashed the service on boot where the stream
    // already existed.
    retention: 'interest',
    storage: 'file',
    maxDeliver: 5,
  },
  AUDIT: {
    name: 'AUDIT',
    subjects: ['AUDIT.>'],
    retention: 'limits',
    storage: 'file',
    maxDeliver: 5,
  },
  BILLING: {
    name: 'BILLING',
    subjects: ['BILLING.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  SECTION: {
    name: 'SECTION',
    subjects: ['SECTION.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  STUDENT: {
    name: 'STUDENT',
    subjects: ['STUDENT.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  GROUP: {
    name: 'GROUP',
    subjects: ['GROUP.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  APPLICATION: {
    name: 'APPLICATION',
    subjects: ['APPLICATION.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  DATA_ERASURE: {
    name: 'DATA_ERASURE',
    subjects: ['DATA_ERASURE.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
    // No consumer acknowledges these, so nothing else would ever remove them.
    maxAgeDays: 7,
  },
  ENQUIRY: {
    name: 'ENQUIRY',
    subjects: ['ENQUIRY.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
    // No consumer acknowledges these, so nothing else would ever remove them.
    maxAgeDays: 7,
  },
  ACADEMIC_YEAR: {
    name: 'ACADEMIC_YEAR',
    subjects: ['ACADEMIC_YEAR.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  // Subject lifecycle (created / updated / deleted / assigned-to-standard /
  // assigned-to-section). Surfaced when subject + holiday + leave services
  // moved off `this.natsClient.emit(pattern, data)` (string variable hidden
  // from the streams-coverage check) to `eventBus.emit('SUBJECT.created', …)`
  // (string literal, now visible) — without these registry entries the publish
  // silently errored with "no stream matches subject".
  SUBJECT: {
    name: 'SUBJECT',
    subjects: ['SUBJECT.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  HOLIDAY: {
    name: 'HOLIDAY',
    subjects: ['HOLIDAY.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  LEAVE: {
    name: 'LEAVE',
    subjects: ['LEAVE.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  IMPERSONATION: {
    name: 'IMPERSONATION',
    subjects: ['IMPERSONATION.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  RESELLER: {
    name: 'RESELLER',
    subjects: ['RESELLER.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  // Streams added alongside EVENT_PATTERNS registry to cover subjects
  // that were already being emitted (via per-service `emitEvent` wrappers
  // that took a string variable, hidden from the old coverage check) but
  // had no matching stream filter. Each one matched a real `.emit()` call
  // in services/workflows so they were silently failing publish in prod.
  STANDARD: {
    name: 'STANDARD',
    subjects: ['STANDARD.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  BOT: {
    name: 'BOT',
    subjects: ['BOT.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  ATTENDANCE_SESSION: {
    name: 'ATTENDANCE_SESSION',
    subjects: ['ATTENDANCE_SESSION.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  ATTENDANCE_ENTRY: {
    name: 'ATTENDANCE_ENTRY',
    subjects: ['ATTENDANCE_ENTRY.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  CONSENT: {
    name: 'CONSENT',
    subjects: ['CONSENT.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  CERTIFICATE: {
    name: 'CERTIFICATE',
    subjects: ['CERTIFICATE.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  TC: {
    name: 'TC',
    subjects: ['TC.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  TIMETABLE: {
    name: 'TIMETABLE',
    subjects: ['TIMETABLE.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  EXPORT: {
    name: 'EXPORT',
    subjects: ['EXPORT.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  FILE: {
    name: 'FILE',
    subjects: ['FILE.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  USER: {
    name: 'USER',
    subjects: ['USER.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  GUARDIAN: {
    name: 'GUARDIAN',
    subjects: ['GUARDIAN.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  STAFF: {
    name: 'STAFF',
    subjects: ['STAFF.>'],
    retention: 'workqueue',
    storage: 'file',
    maxDeliver: 3,
  },
  DLQ: {
    name: 'DLQ',
    subjects: ['DLQ.>'],
    retention: 'limits',
    storage: 'file',
    // Upper bound for the dlq-reader consumer, which redelivers on a transient
    // persist failure (DB down) so a dead-letter is never silently lost.
    maxDeliver: 5,
  },
};

// biome-ignore lint/style/noNonNullAssertion: DLQ is always defined in STREAMS above
export const DEFAULT_DLQ_STREAM: StreamConfig = STREAMS.DLQ!;

/** Consumer config for the audit log writer (used by AuditConsumer in api-gateway) */
export const AUDIT_LOG_CONSUMER = {
  /** Durable name — survives consumer restarts */
  durable_name: 'audit-log-consumer',
  // Filter must match the emit subject exactly. Audit emits go out as
  // `AUDIT.log` (uppercase) from `@roviq/audit/audit-emitter` — a previous
  // lowercase value here would have routed nothing if any caller had
  // wired the constant up. The audit consumer in api-gateway already
  // hardcoded `'AUDIT.log'`, so this is the corrected canonical source.
  filter_subject: 'AUDIT.log',
  /** Each message must be explicitly acked */
  ack_policy: 'explicit',
  /** Max unacked messages before back-pressure kicks in */
  max_ack_pending: 1000,
  /** Max delivery attempts before terminal (sent to DLQ) */
  max_deliver: 5,
} as const;

/**
 * Consumer config for the DLQ reader (used by DlqConsumer in api-gateway, ROV-19).
 * Canonical source so the stream name, subject filter, and delivery cap live in
 * one place instead of being hardcoded in the consumer.
 */
export const DLQ_READER_CONSUMER = {
  /** Durable name — survives consumer restarts */
  durable_name: 'dlq-reader',
  /** Matches every dead-letter subject (DLQ.<ORIGIN_STREAM>) */
  filter_subject: 'DLQ.>',
  /** Each message must be explicitly acked */
  ack_policy: 'explicit',
  // Derived from the stream contract so the consumer can never exceed it
  // (the jetstream-drift gate enforces consumer max_deliver <= stream maxDeliver).
  max_deliver: DEFAULT_DLQ_STREAM.maxDeliver,
} as const;
