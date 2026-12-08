import { startTelemetry } from './telemetry-lifecycle.ts';

// Preloaded with `--import` before the app, so instrumentations patch modules before they load.
const env = process.env;
await startTelemetry({
  endpoint: env['OTEL_EXPORTER_OTLP_ENDPOINT'],
  serviceName: env['OTEL_SERVICE_NAME'],
  serviceVersion: env['OTEL_SERVICE_VERSION'],
  environment: env['NODE_ENV'],
});
