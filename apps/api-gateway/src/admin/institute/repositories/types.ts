import type { resellers } from '@roviq/database';

export type AdminResellerStatusRow = Pick<
  typeof resellers.$inferSelect,
  'id' | 'status' | 'isActive'
>;
