import { Reflector } from '@nestjs/core';
import type { AuditEventPayload } from '../audit-emitter.ts';

export interface AuditEntityOptions {
  entityType: string;
  /** Path of the argument that holds the entity's id, e.g. `'id'` or `'input.studentProfileId'`. */
  idFrom: string;
  actionType: AuditEventPayload['actionType'];
}

/**
 * On a mutation whose name does not say what it changes: the entity its audit row is about and
 * the action. The id is taken only when the mutation succeeded.
 */
export const AuditEntity = Reflector.createDecorator<AuditEntityOptions>();
