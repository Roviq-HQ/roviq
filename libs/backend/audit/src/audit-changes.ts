import type { AuditEventPayload } from './audit-emitter';

type AuditChanges = NonNullable<AuditEventPayload['changes']>;

const marked = new WeakMap<object, AuditChanges>();

/**
 * For a mutation whose arguments do not show the old value: call with the request before
 * returning, and the audit row names what changed, old and new.
 */
export function markAuditChanges(req: object, changes: AuditChanges): void {
  marked.set(req, { ...marked.get(req), ...changes });
}

export function markedAuditChanges(req: object): AuditChanges | null {
  return marked.get(req) ?? null;
}
