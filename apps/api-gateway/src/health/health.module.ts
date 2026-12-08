import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { DlqModule } from '../dlq/dlq.module.ts';
import { HealthController } from './health.controller.ts';
import { NatsHealthIndicator } from './indicators/nats.health.ts';
import { PostgresHealthIndicator } from './indicators/postgres.health.ts';
import { RedisHealthIndicator } from './indicators/redis.health.ts';
import { StorageHealthIndicator } from './indicators/storage.health.ts';
import { TemporalHealthIndicator } from './indicators/temporal.health.ts';

const INDICATORS = [
  PostgresHealthIndicator,
  RedisHealthIndicator,
  NatsHealthIndicator,
  TemporalHealthIndicator,
  StorageHealthIndicator,
];

@Module({
  imports: [TerminusModule, DlqModule], // DlqModule exports the shared NATS connection
  controllers: [HealthController],
  providers: INDICATORS,
  exports: INDICATORS,
})
export class HealthModule {}
