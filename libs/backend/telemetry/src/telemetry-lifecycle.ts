import type * as TelemetrySdkModule from './telemetry-sdk.ts';

export interface TelemetryOptions {
  /** OTLP gRPC endpoint; unset turns telemetry off. */
  endpoint: string | undefined;
  serviceName: string | undefined;
  serviceVersion: string | undefined;
  environment: string | undefined;
}

interface TelemetrySdk {
  start(): void;
  shutdown(): Promise<void>;
}

type SdkModule = Pick<typeof TelemetrySdkModule, 'createTelemetrySdk' | 'interceptModuleImports'>;

// Loaded only when telemetry is on: the SDK and its instrumentations take ~0.2-0.5 s to load.
const loadSdkModule = (): Promise<SdkModule> => import('./telemetry-sdk.ts');

let activeSdk: TelemetrySdk | null = null;
// Set before the first await, so a second call during the start does not start another SDK.
let starting = false;

/**
 * Starts the OpenTelemetry SDK when an endpoint is set. Registers no signal handler: the app's
 * graceful shutdown owns the signal and calls `shutdownTelemetry()` after the app closed.
 */
export async function startTelemetry(
  options: TelemetryOptions,
  loadSdk: () => Promise<SdkModule> = loadSdkModule,
): Promise<boolean> {
  if (!options.endpoint || starting || activeSdk) return false;
  starting = true;
  const { createTelemetrySdk, interceptModuleImports } = await loadSdk();
  const importsIntercepted = interceptModuleImports();
  const sdk = createTelemetrySdk(options.endpoint, options);
  sdk.start();
  activeSdk = sdk;
  starting = false;
  await importsIntercepted();
  return true;
}

export function isTelemetryActive(): boolean {
  return activeSdk !== null;
}

/** Flushes and stops the SDK; a no-op when telemetry is off. */
export async function shutdownTelemetry(): Promise<void> {
  const sdk = activeSdk;
  activeSdk = null;
  await sdk?.shutdown();
}
