import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, type NodePgDatabase, nodePgRawTextTypes } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { RoviqDrizzleLogger } from './logger.ts';
import { relations } from './schema/relations.ts';

export const DRIZZLE_DB = Symbol('DRIZZLE_DB');
/** The pg Pool behind DRIZZLE_DB, so DatabaseModule can end it on shutdown. */
export const DRIZZLE_POOL = Symbol('DRIZZLE_POOL');

/** Full-typed Drizzle DB: the relations give `db.query.*` its types. */
export type DrizzleDB = NodePgDatabase<typeof relations>;

/**
 * Create a typed DrizzleDB from a pg Pool (for use outside NestJS DI). The pool's connections
 * hand dates and timestamps to `execute()` as text, the same as a query built from the schema
 * reads them: Drizzle sets these parsers only for queries it maps, and node-postgres would
 * otherwise turn a `date` into a `Date` at local midnight.
 */
export function createDrizzleDb(pool: Pool, logger?: RoviqDrizzleLogger): DrizzleDB {
  pool.options.types ??= nodePgRawTextTypes;
  return drizzle({ client: pool, relations, logger });
}

export const drizzleProviders: Provider[] = [
  {
    provide: DRIZZLE_POOL,
    inject: [ConfigService],
    useFactory: (config: ConfigService): Pool =>
      new Pool({
        connectionString: config.getOrThrow<string>('DATABASE_URL'),
        max: 20,
        idleTimeoutMillis: 30_000,
      }),
  },
  {
    provide: DRIZZLE_DB,
    inject: [DRIZZLE_POOL],
    useFactory: (pool: Pool): DrizzleDB => createDrizzleDb(pool, new RoviqDrizzleLogger()),
  },
];
