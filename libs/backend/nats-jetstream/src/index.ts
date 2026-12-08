// @roviq/nats-jetstream — NestJS JetStream custom transport

// Client
export { JetStreamClient } from './client/jetstream.client.ts';
// Context
export { JetStreamContext, type JetStreamMeta } from './context/jetstream.context.ts';
// DLQ
export { type DlqMessage, publishToDlq } from './dlq/dlq.handler.ts';
// Types
export type {
  ConsumerExtras,
  DlqOptions,
  JetStreamServerOptions,
  PullOptions,
  ResolvedConsumerConfig,
  RetryOptions,
  StreamConfig,
} from './interfaces/jetstream.options.ts';
export { type NatsServerOptions, natsServerOptions } from './nats-url.ts';
export { connectJetStreamMicroservice } from './server/connect.ts';
export { deadLetterErrorText } from './server/error-text.ts';
export { DeserializationError, HandlerTimeoutError } from './server/errors.ts';
// Server
export { JetStreamServer } from './server/jetstream.server.ts';
export { RethrowRpcExceptionFilter } from './server/rethrow-rpc-exception.filter.ts';
// Event subject registry — single source of truth for every NATS subject
// emitted or subscribed to. `EventBusService.emit` accepts only `EventPattern`.
export {
  EVENT_PATTERNS,
  type EventPattern,
  flattenEventPatterns,
} from './streams/event-patterns.ts';
// Zod payload schemas paired to every EVENT_PATTERNS leaf.
export {
  type EventPayload,
  eventPayloadSchemas,
  flatEventSchemas,
} from './streams/event-schemas.ts';
export { type GatewayConsumer, gatewayConsumer } from './streams/gateway-consumer.ts';
// Streams
export {
  AUDIT_LOG_CONSUMER,
  DEFAULT_DLQ_STREAM,
  DLQ_READER_CONSUMER,
  STREAMS,
} from './streams/stream.config.ts';
export { ensureStreams } from './streams/stream.manager.ts';
