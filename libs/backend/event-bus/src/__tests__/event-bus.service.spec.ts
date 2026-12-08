import { Logger } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { createMock } from '@roviq/testing';
import { type Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { EventBusService } from '../event-bus.service.ts';

const SUBJECT = EVENT_PATTERNS.STUDENT.promoted;
const VALID = {
  studentProfileId: '0193a5b2-7c4e-7a10-8000-000000000001',
  tenantId: '0193a5b2-7c4e-7a10-8000-000000000002',
};
// Type-correct strings that the subject's schema refuses: neither is a UUID.
const BROKEN = { studentProfileId: 'not-a-uuid', tenantId: 'not-a-uuid' };

function setup(published: Observable<unknown> = of(undefined)) {
  const natsClient = createMock<ClientProxy>();
  natsClient.emit.mockReturnValue(published);
  return { natsClient, service: new EventBusService(natsClient) };
}

describe('EventBusService.emit', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('with the payload check on', () => {
    it('should throw a ZodError and not publish a payload that breaks the schema', () => {
      vi.stubEnv('NODE_ENV', 'test');
      vi.stubEnv('NATS_VALIDATE_PAYLOADS', undefined);
      const { natsClient, service } = setup();

      expect(() => service.emit(SUBJECT, BROKEN)).toThrow(ZodError);
      expect(natsClient.emit).not.toHaveBeenCalled();
    });

    it('should publish a valid payload under its subject', () => {
      vi.stubEnv('NODE_ENV', 'test');
      vi.stubEnv('NATS_VALIDATE_PAYLOADS', undefined);
      const { natsClient, service } = setup();

      service.emit(SUBJECT, VALID);

      expect(natsClient.emit).toHaveBeenCalledTimes(1);
      expect(natsClient.emit).toHaveBeenCalledWith(SUBJECT, VALID);
    });
  });

  it('should publish a broken payload when NATS_VALIDATE_PAYLOADS is false', () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('NATS_VALIDATE_PAYLOADS', 'false');
    const { natsClient, service } = setup();

    service.emit(SUBJECT, BROKEN);

    expect(natsClient.emit).toHaveBeenCalledWith(SUBJECT, BROKEN);
  });

  it('should publish a broken payload in production when the flag is unset', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NATS_VALIDATE_PAYLOADS', undefined);
    const { natsClient, service } = setup();

    service.emit(SUBJECT, BROKEN);

    expect(natsClient.emit).toHaveBeenCalledWith(SUBJECT, BROKEN);
  });

  it('should refuse a broken payload in production when NATS_VALIDATE_PAYLOADS is true', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NATS_VALIDATE_PAYLOADS', 'true');
    const { natsClient, service } = setup();

    expect(() => service.emit(SUBJECT, BROKEN)).toThrow(ZodError);
    expect(natsClient.emit).not.toHaveBeenCalled();
  });

  it('should log a warning and not throw when the publish fails', () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('NATS_VALIDATE_PAYLOADS', undefined);
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const { service } = setup(throwError(() => new Error('NATS unreachable')));

    expect(() => service.emit(SUBJECT, VALID)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      {
        'event_bus.emit.failed': true,
        'event_bus.subject': SUBJECT,
        'event_bus.subject_prefix': 'STUDENT',
        err: new Error('NATS unreachable'),
      },
      `Failed to emit ${SUBJECT}`,
    );
  });
});
