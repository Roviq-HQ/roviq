import type { AuditEventPayload } from './audit-emitter.ts';

type AuditChanges = NonNullable<AuditEventPayload['changes']>;

const marked = new WeakMap<object, AuditChanges>();

/**
 * For a mutation whose arguments do not show the old value: call with the request before
 * returning, and the audit row names what changed, old and new.
 */
export function markAuditChanges(req: object, changes: AuditChanges): void {
  marked.set(req, { ...marked.get(req), ...changes });
}

/** Reads and clears the mark, so the next mutation of the same request starts without one. */
export function takeAuditChanges(req: object): AuditChanges | null {
  const changes = marked.get(req) ?? null;
  marked.delete(req);
  return changes;
}
