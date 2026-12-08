import type { NatsConnection } from '@nats-io/nats-core';
import { createMock } from '@roviq/testing';
import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { DlqConsumer, toDlqRow } from '../dlq.consumer.ts';

const { consumerGet } = vi.hoisted(() => ({ consumerGet: vi.fn() }));

vi.mock('@nats-io/jetstream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nats-io/jetstream')>()),
  jetstream: () => ({ consumers: { get: consumerGet } }),
  jetstreamManager: async () => ({ consumers: { info: vi.fn().mockResolvedValue({}) } }),
}));

describe('DlqConsumer start', () => {
  it('should fail the boot when the consumer cannot be reached', async () => {
    consumerGet.mockRejectedValueOnce(new Error('timeout'));
    const consumer = new DlqConsumer(createMock<NatsConnection>(), createMock<pg.Pool>());

    await expect(consumer.onModuleInit()).rejects.toThrow('timeout');
  });
});

describe('toDlqRow', () => {
  it('maps a DlqMessage + stream seq to a dlq_messages row', () => {
    const row = toDlqRow(
      {
        originalSubject: 'NOTIFICATION.user.created',
        payload: { userId: 'u1' },
        error: 'Handler 503',
        retryCount: 5,
        correlationId: 'corr-1',
        tenantId: 't1',
        failedAt: '2026-05-27T00:00:00.000Z',
      },
      42n,
    );
    expect(row).toEqual({
      dlqStreamSeq: 42n,
      originalSubject: 'NOTIFICATION.user.created',
      originStream: 'NOTIFICATION',
      payload: { userId: 'u1' },
      error: 'Handler 503',
      retryCount: 5,
      correlationId: 'corr-1',
      tenantId: 't1',
      failedAt: '2026-05-27T00:00:00.000Z',
    });
  });

  it('defaults tenantId to null and derives originStream when tenantId absent', () => {
    const row = toDlqRow(
      {
        originalSubject: 'AUDIT.log',
        payload: null,
        error: 'x',
        retryCount: 3,
        correlationId: 'c',
        failedAt: '2026-05-27T00:00:00.000Z',
      },
      7n,
    );
    expect(row.tenantId).toBeNull();
    expect(row.originStream).toBe('AUDIT');
  });

  it('should store no institute when the publisher sent an empty tenant id', () => {
    const row = toDlqRow(
      {
        originalSubject: 'AUDIT.log',
        payload: null,
        error: 'Malformed JSON payload',
        retryCount: 1,
        correlationId: 'unknown',
        tenantId: '',
        failedAt: '2026-05-27T00:00:00.000Z',
      },
      8n,
    );

    expect(row.tenantId).toBeNull();
  });
});
