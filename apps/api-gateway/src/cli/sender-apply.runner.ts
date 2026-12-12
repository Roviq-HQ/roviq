import { randomUUID } from 'node:crypto';
import type { AuditEmitter } from '@roviq/audit';
import { BusinessException, type PlatformContext } from '@roviq/common-types';
import type {
  AdminMessagingService,
  PlatformSenderChange,
} from '../admin/messaging/admin-messaging.service.ts';

/** What `pnpm sender:apply` was asked for, already validated. */
export interface SenderApplyRequest {
  providerNumberId: string;
  /** Null when `--account-id` is not given: the provider names the number's account. */
  providerAccountId: string | null;
  /** Null when `--display-number` is not given: the number as the provider shows it. */
  displayNumber: string | null;
  /** Null when `--daily-cap` is not given: the provider's limit for the number, else 250. */
  dailyCap: number | null;
  instituteDailyCap: number | null;
  accessToken: string;
}

export class SenderApplyUsageError extends Error {}

const DIGITS = /^\d{1,32}$/;
const E164 = /^\+[1-9]\d{6,14}$/;
const TOKEN_MAX_LENGTH = 4096;
export const SENDER_APPLY_ORIGIN = 'service:sender-apply';

/** The same rules as `RegisterMessagingSenderInput`; a refusal names the option, never a value. */
export function senderApplyRequest(
  options: Record<string, string | undefined>,
  stdin: string,
): SenderApplyRequest {
  const need = (name: string): string => {
    const value = options[name];
    if (value === undefined || value === '')
      throw new SenderApplyUsageError(`--${name} is required`);
    return value;
  };
  const digitsOf = (name: string, value: string): string => {
    if (!DIGITS.test(value)) throw new SenderApplyUsageError(`--${name} must be digits`);
    return value;
  };
  const digits = (name: string): string => digitsOf(name, need(name));
  const count = (name: string, value: string): number => {
    if (!/^[1-9]\d{0,8}$/.test(value)) {
      throw new SenderApplyUsageError(`--${name} must be a whole number of at least 1`);
    }
    return Number(value);
  };
  const given = (name: string): string | null => {
    const value = options[name];
    return value === undefined || value === '' ? null : value;
  };
  const displayNumber = given('display-number');
  if (displayNumber !== null && !E164.test(displayNumber)) {
    throw new SenderApplyUsageError('--display-number must be E.164 with a leading +');
  }
  const cap = given('daily-cap');
  const share = given('institute-daily-cap');
  const account = given('account-id');
  const accessToken = stdin.trim();
  if (accessToken === '') {
    throw new SenderApplyUsageError('The access token is read from standard input; none was given');
  }
  if (accessToken.length > TOKEN_MAX_LENGTH || /\s/.test(accessToken)) {
    throw new SenderApplyUsageError('The access token on standard input is not one token');
  }
  return {
    providerNumberId: digits('number-id'),
    providerAccountId: account === null ? null : digitsOf('account-id', account),
    displayNumber,
    dailyCap: cap === null ? null : count('daily-cap', cap),
    instituteDailyCap: share === null ? null : count('institute-daily-cap', share),
    accessToken,
  };
}

/**
 * Applies the sender and writes the audit record the mutation's interceptor would have written.
 * Returns the one line to print: what changed, `unchanged`, or the refusal's code.
 */
export async function runSenderApply(
  deps: { service: AdminMessagingService; audit: AuditEmitter; ctx: PlatformContext },
  request: SenderApplyRequest,
): Promise<{ line: string; ok: boolean }> {
  let changes: PlatformSenderChange[];
  let senderId: string;
  try {
    const applied = await deps.service.applyPlatformSender(deps.ctx, request);
    changes = applied.changes;
    senderId = applied.sender.id;
  } catch (err) {
    if (err instanceof BusinessException) return { line: err.code, ok: false };
    throw err;
  }
  if (changes.length === 0) return { line: 'unchanged', ok: true };
  // Awaited, and published after the template sync request on the same connection: once this is
  // acknowledged that request has left too, so the process may end.
  await deps.audit.emit({
    scope: 'platform',
    tenantId: null,
    resellerId: null,
    userId: deps.ctx.userId,
    actorId: deps.ctx.userId,
    impersonatorId: null,
    impersonationSessionId: null,
    action: 'senderApply',
    actionType: changes.includes('registered') ? 'CREATE' : 'UPDATE',
    entityType: 'MessagingSender',
    entityId: senderId,
    changes: null,
    metadata: {
      changes,
      input: {
        providerNumberId: request.providerNumberId,
        providerAccountId: request.providerAccountId,
        displayNumber: request.displayNumber,
        dailyCap: request.dailyCap,
        instituteDailyCap: request.instituteDailyCap,
        accessToken: '[REDACTED]',
      },
    },
    correlationId: randomUUID(),
    source: 'cli',
    syntheticOrigin: SENDER_APPLY_ORIGIN,
  });
  return { line: changes.join(', '), ok: true };
}
