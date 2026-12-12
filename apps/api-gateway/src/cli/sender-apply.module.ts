import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuditModule } from '@roviq/audit';
import { DatabaseModule } from '@roviq/database';
import { EventBusModule } from '@roviq/event-bus';
import { RedisModule } from '@roviq/redis';
import { AdminMessagingCoreModule } from '../admin/messaging/admin-messaging-core.module.ts';
import { validate } from '../config/env.validation.ts';
import { NatsJetStreamModule } from '../nats/nats-jetstream.module.ts';

/** The gateway's own settings and stores, and the sender service; no HTTP, GraphQL or workers. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate }),
    DatabaseModule,
    RedisModule,
    NatsJetStreamModule,
    EventBusModule,
    AuditModule,
    AdminMessagingCoreModule,
  ],
})
export class SenderApplyModule {}
