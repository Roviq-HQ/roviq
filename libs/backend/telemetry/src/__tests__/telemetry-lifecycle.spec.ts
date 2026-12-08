import { metrics } from '@opentelemetry/api';
import type { NodeSDK } from '@opentelemetry/sdk-node';
import { createMock } from '@roviq/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isTelemetryActive,
  shutdownTelemetry,
  startTelemetry,
  type TelemetryOptions,
} from '../telemetry-lifecycle.ts';

const OPTIONS: TelemetryOptions = {
  endpoint: 'http://collector:4317',
  serviceName: 'api-gateway',
  serviceVersion: '1.2.3',
  environment: 'production',
};

function fakeSdkModule() {
  const sdk = createMock<NodeSDK>({ start: vi.fn(), shutdown: vi.fn(async () => undefined) });
  const createTelemetrySdk = vi.fn(() => sdk);
  const acknowledged = vi.fn(async () => undefined);
  const interceptModuleImports = vi.fn(() => acknowledged);
  return {
    sdk,
    load: vi.fn(async () => ({ createTelemetrySdk, interceptModuleImports })),
    createTelemetrySdk,
    interceptModuleImports,
    acknowledged,
  };
}

describe('startTelemetry', () => {
  afterEach(async () => {
    await shutdownTelemetry();
    vi.unstubAllEnvs();
  });

  it('should not load or start the SDK when no endpoint is set', async () => {
    const { load } = fakeSdkModule();

    const started = await startTelemetry({ ...OPTIONS, endpoint: undefined }, load);

    expect(started).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(isTelemetryActive()).toBe(false);
  });

  it('should treat an empty endpoint as unset', async () => {
    const { load } = fakeSdkModule();

    expect(await startTelemetry({ ...OPTIONS, endpoint: '' }, load)).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it('should start the SDK for the endpoint when one is set', async () => {
    const { load, sdk, createTelemetrySdk } = fakeSdkModule();

    const started = await startTelemetry(OPTIONS, load);

    expect(started).toBe(true);
    expect(createTelemetrySdk).toHaveBeenCalledWith('http://collector:4317', OPTIONS);
    expect(sdk.start).toHaveBeenCalledTimes(1);
    expect(isTelemetryActive()).toBe(true);
  });

  it('should hook ES module imports before the SDK starts and wait for the loader', async () => {
    const { load, sdk, interceptModuleImports, acknowledged } = fakeSdkModule();

    await startTelemetry(OPTIONS, load);

    expect(interceptModuleImports).toHaveBeenCalledTimes(1);
    expect(interceptModuleImports.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(sdk.start).mock.invocationCallOrder[0] ?? 0,
    );
    expect(acknowledged).toHaveBeenCalledTimes(1);
    expect(acknowledged.mock.invocationCallOrder[0]).toBeGreaterThan(
      vi.mocked(sdk.start).mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
  });

  it('should start the SDK only once, also while the first start is loading it', async () => {
    const first = fakeSdkModule();
    const second = fakeSdkModule();
    const third = fakeSdkModule();

    const starting = startTelemetry(OPTIONS, first.load);

    expect(await startTelemetry(OPTIONS, second.load)).toBe(false);
    expect(await starting).toBe(true);
    expect(await startTelemetry(OPTIONS, third.load)).toBe(false);
    expect(second.load).not.toHaveBeenCalled();
    expect(third.load).not.toHaveBeenCalled();
  });

  it('should register no signal handler in either branch', async () => {
    const before = process.listenerCount('SIGTERM') + process.listenerCount('SIGINT');

    await startTelemetry({ ...OPTIONS, endpoint: undefined }, fakeSdkModule().load);
    await startTelemetry(OPTIONS, fakeSdkModule().load);

    expect(process.listenerCount('SIGTERM') + process.listenerCount('SIGINT')).toBe(before);
  });

  it('should leave the SDK unloaded when the preload runs without an endpoint', async () => {
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', '');
    vi.resetModules();

    await import('../init-telemetry.ts');
    const lifecycle = await import('../telemetry-lifecycle.ts');

    expect(lifecycle.isTelemetryActive()).toBe(false);
  });
});

describe('shutdownTelemetry', () => {
  it('should flush and stop a started SDK once', async () => {
    const { load, sdk } = fakeSdkModule();
    await startTelemetry(OPTIONS, load);

    await shutdownTelemetry();
    await shutdownTelemetry();

    expect(sdk.shutdown).toHaveBeenCalledTimes(1);
    expect(isTelemetryActive()).toBe(false);
  });

  it('should resolve when telemetry is off', async () => {
    await expect(shutdownTelemetry()).resolves.toBeUndefined();
  });
});

describe('OpenTelemetry API without an SDK', () => {
  it('should hand out meters whose instruments record nothing and never call back', () => {
    const meter = metrics.getMeter('resilience');
    const callback = vi.fn();

    meter.createObservableGauge('circuit_breaker_state').addCallback(callback);
    meter.createCounter('audit_events_consumed_total').add(1, { tenant_id: 't' });
    meter.createHistogram('latency').record(5);

    expect(callback).not.toHaveBeenCalled();
    expect(metrics.getMeterProvider().constructor.name).toBe('NoopMeterProvider');
  });
});
