import { Inject, Injectable } from '@nestjs/common';
import {
  BusinessException,
  ErrorCode,
  MESSAGING_SENDER_STATE_MACHINE,
  MessagingSenderStatus,
  type PlatformContext,
} from '@roviq/common-types';
import { MessagingTokenCipher } from '@roviq/crypto';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { REDIS_CLIENT, senderResetKeys } from '@roviq/redis';
import type { Redis } from 'ioredis';
import type {
  FindMessagingSenderNumbersInput,
  RegisterMessagingSenderInput,
  UpdateMessagingSenderInput,
} from './dto/messaging-sender.dto.ts';
import { AdminMessagingRepository } from './repositories/admin-messaging.repository.ts';
import type {
  MessagingSenderCandidate,
  MessagingSenderRecord,
  MessagingTemplateRecord,
  SmsUsageRecord,
  UpdateMessagingSenderData,
  WhatsAppUsageRecord,
} from './repositories/types.ts';
import {
  type AccountNumbers,
  MANAGEMENT_PERMISSION,
  MESSAGING_PERMISSION,
  type ProviderFailure,
  WhatsAppProviderClient,
} from './whatsapp-provider-client.ts';

/** What `applyPlatformSender` brings the platform's sender to. */
/** A new number at the provider may start this many conversations in 24 hours. */
export const DEFAULT_DAILY_CAP = 250;

/** Null on a value: the provider's own for a new sender, the stored one for an existing sender. */
export interface PlatformSenderSettings {
  providerNumberId: string;
  /** Null: the account is the one the provider names for the number. */
  providerAccountId: string | null;
  /** Null: the number as the provider shows it. */
  displayNumber: string | null;
  accessToken: string;
  /** Null: the provider's messaging limit for the number, else `DEFAULT_DAILY_CAP`. */
  dailyCap: number | null;
  instituteDailyCap?: number | null;
}

export type PlatformSenderChange = 'registered' | 'token replaced' | 'caps updated';

@Injectable()
export class AdminMessagingService {
  constructor(
    private readonly repo: AdminMessagingRepository,
    private readonly cipher: MessagingTokenCipher,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly provider: WhatsAppProviderClient,
    private readonly eventBus: EventBusService,
  ) {}

  list(ctx: PlatformContext): Promise<MessagingSenderRecord[]> {
    return this.repo.list(ctx);
  }

  async register(
    ctx: PlatformContext,
    input: RegisterMessagingSenderInput,
  ): Promise<MessagingSenderRecord> {
    const tenantId = input.tenantId ?? null;
    const instituteDailyCap = input.instituteDailyCap ?? null;
    if (tenantId && instituteDailyCap !== null) refuseInstituteShare();
    // Before anything is stored: a token that cannot manage the account's templates is useless,
    // and the number must be one of that account's. Without an account id the number names it.
    await this.assertPermissions(input.accessToken);
    const providerAccountId =
      input.providerAccountId ??
      (await this.accountOfNumber(input.providerNumberId, input.accessToken));
    const numbers = await this.numbersOfAccount(providerAccountId, input.accessToken);
    const number = numbers.find((n) => n.providerNumberId === input.providerNumberId);
    if (!number) {
      throw new BusinessException(
        ErrorCode.MESSAGING_NUMBER_NOT_IN_ACCOUNT,
        'The number id is not a number of the given provider account; nothing was stored',
      );
    }
    // The number as people see it is the provider's; a typed one may only repeat it.
    const displayNumber = input.displayNumber ?? number.displayNumber;
    if (displayNumber !== number.displayNumber) {
      throw new BusinessException(
        ErrorCode.VALIDATION_FAILED,
        'displayNumber is not the number the provider shows for this number id; nothing was stored',
      );
    }
    const dailyCap =
      input.dailyCap ??
      (await this.provider.messagingLimit(input.providerNumberId, input.accessToken)) ??
      DEFAULT_DAILY_CAP;

    const result = await this.repo.register(ctx, {
      tenantId,
      providerNumberId: input.providerNumberId,
      providerAccountId,
      displayNumber,
      accessTokenEncrypted: this.cipher.encrypt(input.accessToken),
      dailyCap,
      instituteDailyCap,
    });
    switch (result.kind) {
      case 'ok':
        this.requestSync(providerAccountId);
        return result.sender;
      case 'institute_not_found':
        throw new BusinessException(ErrorCode.INSTITUTE_NOT_FOUND, 'Institute not found');
      case 'sender_exists':
        throw new BusinessException(
          ErrorCode.MESSAGING_SENDER_EXISTS,
          'A live sender already exists for this institute or platform, or the number is registered',
        );
    }
  }

  /**
   * Brings the platform's sender to the given values, for a deployment that applies its settings
   * with no admin signed in (#678): registers it when no sender has the number, replaces the
   * token when the stored one differs, updates the display number and caps when they differ.
   * Each step is the mutation's own path, so the provider check, the encryption and the template
   * sync are the same. Returns what changed; an empty list means nothing did.
   */
  async applyPlatformSender(
    ctx: PlatformContext,
    wanted: PlatformSenderSettings,
  ): Promise<{ sender: MessagingSenderRecord; changes: PlatformSenderChange[] }> {
    const existing = (await this.repo.list(ctx)).find(
      (s) => s.providerNumberId === wanted.providerNumberId,
    );
    if (!existing) {
      // A platform sender on another number, or this number under an institute, is refused there.
      const sender = await this.register(ctx, { ...wanted });
      return { sender, changes: ['registered'] };
    }
    if (existing.scope !== 'platform') {
      throw new BusinessException(
        ErrorCode.MESSAGING_SENDER_EXISTS,
        'The number is registered as an institute sender; nothing was changed',
      );
    }
    const changes: PlatformSenderChange[] = [];
    let sender = existing;
    const stored = await this.repo.findTokenEncrypted(ctx, existing.id);
    if (stored === null) throw notFound(existing.id);
    if (this.cipher.decrypt(stored) !== wanted.accessToken) {
      sender = await this.rotateToken(ctx, existing.id, wanted.accessToken);
      changes.push('token replaced');
    }
    const instituteDailyCap = wanted.instituteDailyCap ?? null;
    // A value not asked for stays as it is stored.
    const account = wanted.providerAccountId ?? sender.providerAccountId;
    const displayNumber = wanted.displayNumber ?? sender.displayNumber;
    const dailyCap = wanted.dailyCap ?? sender.dailyCap;
    if (
      sender.displayNumber !== displayNumber ||
      sender.providerAccountId !== account ||
      sender.dailyCap !== dailyCap ||
      sender.instituteDailyCap !== instituteDailyCap
    ) {
      sender = await this.update(ctx, existing.id, {
        displayNumber,
        ...(account !== null &&
          sender.providerAccountId !== account && {
            providerAccountId: account,
          }),
        dailyCap,
        instituteDailyCap,
      });
      changes.push('caps updated');
    }
    return { sender, changes };
  }

  /**
   * The numbers the token may send from, for the form that registers a sender (#677). The
   * accounts are the one given, else the one a given number belongs to (#681), else those of
   * the token's self-inspection; an account whose templates the token may not list is left out.
   * Stores nothing.
   */
  async findNumbers(
    ctx: PlatformContext,
    input: FindMessagingSenderNumbersInput,
  ): Promise<MessagingSenderCandidate[]> {
    const token = input.accessToken;
    await this.assertPermissions(token);
    const given = input.providerAccountId ?? null;
    const number = input.providerNumberId ?? null;
    let accountIds: string[];
    if (given !== null) {
      accountIds = [given];
    } else if (number !== null) {
      accountIds = [await this.accountOfNumber(number, token)];
    } else {
      const granted = await this.provider.grantedAccounts(token);
      if (granted.kind === 'unknown') {
        throw new BusinessException(
          ErrorCode.MESSAGING_ACCOUNT_ID_NEEDED,
          'The provider would not say which accounts the token is for; give the number id or the account id',
        );
      }
      if (granted.kind !== 'ok') throw refusal(granted.kind);
      accountIds = granted.accountIds;
    }

    const answers = await Promise.all(
      accountIds.map(async (id) => ({ id, answer: await this.provider.accountNumbers(id, token) })),
    );
    const failures = answers.flatMap(({ answer }) => (answer.kind === 'ok' ? [] : [answer.kind]));
    // A token refused outright, or a provider that did not answer, says nothing about the rest.
    for (const fatal of ['invalid_token', 'unreachable'] as const) {
      if (failures.includes(fatal)) throw refusal(fatal);
    }
    const reached = answers.flatMap(({ id, answer }) =>
      answer.kind === 'ok' ? [{ id, answer }] : [],
    );
    const [firstFailure] = failures;
    if (reached.length === 0 && firstFailure !== undefined) throw refusal(firstFailure);

    const candidates = reached.flatMap(({ id, answer }) => toCandidates(id, answer));
    const registered = await this.repo.registeredNumberIds(
      ctx,
      candidates.map((c) => c.providerNumberId),
    );
    return candidates.map((c) => ({ ...c, alreadyRegistered: registered.has(c.providerNumberId) }));
  }

  async update(
    ctx: PlatformContext,
    id: string,
    input: UpdateMessagingSenderInput,
  ): Promise<MessagingSenderRecord> {
    const existing = await this.getOrThrow(ctx, id);
    if (existing.scope === 'institute' && input.instituteDailyCap != null) {
      refuseInstituteShare();
    }
    // An institute reads the template rows of its sender's account: the sender's own token must
    // be the account's, as at registration.
    if (input.providerAccountId !== undefined) {
      const stored = await this.repo.findTokenEncrypted(ctx, id);
      if (stored === null) throw notFound(id);
      await this.assertTokenFits(input.providerAccountId, this.cipher.decrypt(stored));
    }
    const data: UpdateMessagingSenderData = {
      ...(input.displayNumber !== undefined && { displayNumber: input.displayNumber }),
      ...(input.providerAccountId !== undefined && {
        providerAccountId: input.providerAccountId,
      }),
      ...(input.dailyCap !== undefined && { dailyCap: input.dailyCap }),
      ...(input.instituteDailyCap !== undefined && { instituteDailyCap: input.instituteDailyCap }),
      ...(input.messagesPerSecond !== undefined && { messagesPerSecond: input.messagesPerSecond }),
    };
    const updated = this.found(await this.repo.update(ctx, id, data), id);
    if (input.providerAccountId !== undefined) this.requestSync(input.providerAccountId);
    return updated;
  }

  async rotateToken(
    ctx: PlatformContext,
    id: string,
    accessToken: string,
  ): Promise<MessagingSenderRecord> {
    const existing = await this.getOrThrow(ctx, id);
    if (existing.providerAccountId !== null) {
      await this.assertTokenFits(existing.providerAccountId, accessToken);
    }
    const sender = this.found(
      await this.repo.replaceToken(ctx, id, this.cipher.encrypt(accessToken)),
      id,
    );
    if (sender.providerAccountId !== null) this.requestSync(sender.providerAccountId);
    return sender;
  }

  /** Asks the notification service to sync the sender's account's templates now (ROV-333). */
  async syncTemplates(ctx: PlatformContext, id: string): Promise<void> {
    const sender = await this.getOrThrow(ctx, id);
    this.requestSync(this.accountOf(sender));
  }

  /** The template rows of the sender's account, by name then language. */
  async templates(ctx: PlatformContext, id: string): Promise<MessagingTemplateRecord[]> {
    const sender = await this.getOrThrow(ctx, id);
    if (sender.providerAccountId === null) return [];
    return this.repo.listTemplates(ctx, sender.providerAccountId);
  }

  pause(ctx: PlatformContext, id: string): Promise<MessagingSenderRecord> {
    return this.transition(ctx, id, MessagingSenderStatus.PAUSED);
  }

  /**
   * The notification service's breaker and throttle of the sender are cleared too: a sender put
   * back after a block sends at once instead of waiting out its cool-down.
   */
  async activate(ctx: PlatformContext, id: string): Promise<MessagingSenderRecord> {
    const sender = await this.transition(ctx, id, MessagingSenderStatus.ACTIVE);
    await this.redis.del(...senderResetKeys(id));
    return sender;
  }

  block(ctx: PlatformContext, id: string): Promise<MessagingSenderRecord> {
    return this.transition(ctx, id, MessagingSenderStatus.BLOCKED);
  }

  async delete(ctx: PlatformContext, id: string): Promise<void> {
    if (!(await this.repo.delete(ctx, id))) throw notFound(id);
  }

  /** `month` is YYYY-MM, already validated by the DTO. */
  whatsAppUsage(ctx: PlatformContext, month: string): Promise<WhatsAppUsageRecord[]> {
    return this.repo.whatsAppUsage(ctx, month);
  }

  /** `month` is YYYY-MM, already validated by the DTO. */
  smsUsage(ctx: PlatformContext, month: string): Promise<SmsUsageRecord[]> {
    return this.repo.smsUsage(ctx, month);
  }

  private async transition(
    ctx: PlatformContext,
    id: string,
    to: MessagingSenderStatus,
  ): Promise<MessagingSenderRecord> {
    const existing = await this.getOrThrow(ctx, id);
    MESSAGING_SENDER_STATE_MACHINE.assertTransition(existing.status, to);
    const updated = await this.repo.setStatus(ctx, id, existing.status, to);
    if (!updated) {
      throw new BusinessException(
        ErrorCode.INVALID_STATE_TRANSITION,
        `Messaging sender ${id} is no longer ${existing.status}`,
      );
    }
    return updated;
  }

  private accountOf(sender: MessagingSenderRecord): string {
    if (sender.providerAccountId === null) {
      throw new BusinessException(
        ErrorCode.MESSAGING_SENDER_ACCOUNT_MISSING,
        `Messaging sender ${sender.id} has no provider account id`,
      );
    }
    return sender.providerAccountId;
  }

  /** The token is accepted, holds both WhatsApp permissions and may manage the account's templates. */
  private async assertTokenFits(providerAccountId: string, accessToken: string): Promise<void> {
    await this.assertPermissions(accessToken);
    const access = await this.provider.templateAccess(providerAccountId, accessToken);
    if (access !== 'ok') throw refusal(access);
  }

  /** The account the provider names for the number; the caller has checked the permissions. */
  private async accountOfNumber(providerNumberId: string, accessToken: string): Promise<string> {
    const answer = await this.provider.accountOfNumber(providerNumberId, accessToken);
    switch (answer.kind) {
      case 'ok':
        return answer.providerAccountId;
      case 'no_account':
        throw new BusinessException(
          ErrorCode.MESSAGING_ACCOUNT_ID_NEEDED,
          'The provider named no account for the number; give the account id',
        );
      case 'invalid_token':
      case 'unreachable':
        throw refusal(answer.kind);
      case 'not_found':
      case 'denied':
        throw new BusinessException(
          ErrorCode.MESSAGING_NUMBER_NOT_FOUND,
          'The number id is not a WhatsApp number this token can see; nothing was stored',
        );
    }
  }

  /** The account's numbers, when the token may manage its templates; permissions checked before. */
  private async numbersOfAccount(providerAccountId: string, accessToken: string) {
    const answer = await this.provider.accountNumbers(providerAccountId, accessToken);
    if (answer.kind !== 'ok') throw refusal(answer.kind);
    return answer.numbers;
  }

  private async assertPermissions(accessToken: string): Promise<void> {
    const permissions = await this.provider.permissions(accessToken);
    if (permissions.kind === 'invalid_token' || permissions.kind === 'unreachable') {
      throw refusal(permissions.kind);
    }
    if (permissions.kind !== 'ok') return;
    for (const permission of [MANAGEMENT_PERMISSION, MESSAGING_PERMISSION]) {
      if (!permissions.granted.has(permission)) {
        throw new BusinessException(
          ErrorCode.MESSAGING_TOKEN_MISSING_PERMISSION,
          `The token lacks the provider permission ${permission}; nothing was stored`,
          { missingPermission: permission },
        );
      }
    }
  }

  /** After the change committed, and not awaited: the sync runs in the notification service. */
  private requestSync(providerAccountId: string): void {
    this.eventBus.emit(EVENT_PATTERNS.NOTIFICATION.WHATSAPP_TEMPLATES_SYNC_REQUESTED, {
      providerAccountId,
      tenantId: null,
    });
  }

  private async getOrThrow(ctx: PlatformContext, id: string): Promise<MessagingSenderRecord> {
    return this.found(await this.repo.findById(ctx, id), id);
  }

  private found(record: MessagingSenderRecord | null, id: string): MessagingSenderRecord {
    if (!record) throw notFound(id);
    return record;
  }
}

function notFound(id: string): BusinessException {
  return new BusinessException(
    ErrorCode.MESSAGING_SENDER_NOT_FOUND,
    `Messaging sender ${id} not found`,
  );
}

function toCandidates(
  providerAccountId: string,
  answer: Extract<AccountNumbers, { kind: 'ok' }>,
): Omit<MessagingSenderCandidate, 'alreadyRegistered'>[] {
  return answer.numbers.map((n) => ({
    providerAccountId,
    accountName: answer.accountName,
    providerNumberId: n.providerNumberId,
    displayNumber: n.displayNumber,
    verifiedName: n.verifiedName,
  }));
}

/** The provider's answer as the code the form explains; its body is never part of it. */
function refusal(failure: ProviderFailure): BusinessException {
  switch (failure) {
    case 'invalid_token':
      return new BusinessException(
        ErrorCode.MESSAGING_TOKEN_INVALID,
        'The provider does not accept this access token; nothing was stored',
      );
    case 'not_found':
      return new BusinessException(
        ErrorCode.MESSAGING_ACCOUNT_NOT_FOUND,
        'The account id is not a WhatsApp account this token can see; nothing was stored',
      );
    case 'denied':
      return new BusinessException(
        ErrorCode.MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES,
        "The token may not manage this account's message templates; nothing was stored",
      );
    case 'unreachable':
      return new BusinessException(
        ErrorCode.MESSAGING_PROVIDER_UNREACHABLE,
        'The provider could not be reached to check the token; nothing was stored',
      );
  }
}

function refuseInstituteShare(): never {
  throw new BusinessException(
    ErrorCode.VALIDATION_FAILED,
    "instituteDailyCap applies only to the platform's sender",
  );
}
