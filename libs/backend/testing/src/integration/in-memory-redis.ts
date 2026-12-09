import { createMock } from '@golevelup/ts-vitest';
import type { Redis, RedisKey } from 'ioredis';

/**
 * Redis stand-in that actually stores values, for integration tests of flows
 * that read back what they wrote (one-time codes, OTP requests, tickets).
 * Covers the string commands those flows use (SET honours EX and NX, SETEX); expiry is honoured lazily.
 */
export function createInMemoryRedis(): Redis {
  const store = new Map<string, { value: string; expiresAt: number | null }>();

  const live = (key: string) => {
    const entry = store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      store.delete(key);
      return undefined;
    }
    return entry;
  };

  const expiryFrom = (args: unknown[]): number | null => {
    const mode = args.indexOf('EX');
    const seconds = mode === -1 ? undefined : args[mode + 1];
    return typeof seconds === 'number' ? Date.now() + seconds * 1000 : null;
  };

  // `set` is assigned beside the mock: `createMock` types it as the shortest overload, which
  // has no NX form and so never answers null.
  const set = async (key: RedisKey, value: string | number | Buffer, ...args: unknown[]) => {
    if (args.includes('NX') && live(String(key))) return null;
    store.set(String(key), { value: String(value), expiresAt: expiryFrom(args) });
    return 'OK' as const;
  };
  const redis = createMock<Redis>({
    get: async (key: string) => live(key)?.value ?? null,
    getdel: async (key: string) => {
      const value = live(key)?.value ?? null;
      store.delete(key);
      return value;
    },
    setex: async (key: RedisKey, seconds: number, value: string | number | Buffer) => {
      store.set(String(key), { value: String(value), expiresAt: Date.now() + seconds * 1000 });
      return 'OK' as const;
    },
    del: async (...keys: (RedisKey | RedisKey[])[]) =>
      keys.flat().filter((key) => store.delete(String(key))).length,
    incr: async (key: string) => {
      const entry = live(key);
      const next = Number(entry?.value ?? 0) + 1;
      store.set(key, { value: String(next), expiresAt: entry?.expiresAt ?? null });
      return next;
    },
    expire: async (key: string, seconds: number) => {
      const entry = live(key);
      if (!entry) return 0;
      entry.expiresAt = Date.now() + seconds * 1000;
      return 1;
    },
    ttl: async (key: string) => {
      const entry = live(key);
      if (!entry) return -2;
      return entry.expiresAt === null ? -1 : Math.ceil((entry.expiresAt - Date.now()) / 1000);
    },
  });
  return Object.assign(redis, { set });
}
