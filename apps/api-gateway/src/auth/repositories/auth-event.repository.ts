import type { NewAuthEventRecord } from './types.ts';

export abstract class AuthEventRepository {
  abstract insert(record: NewAuthEventRecord): Promise<void>;
}
