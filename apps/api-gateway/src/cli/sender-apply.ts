/**
 * Applies the platform's WhatsApp sender with no admin signed in (#678): a deployment runs it
 * with the access token on standard input. It prints one line: `registered`, `token replaced`,
 * `caps updated`, `unchanged`, or an error code. The token is never printed or logged.
 *
 * Usage: sender-apply --number-id <id> [--account-id <id>] [--display-number <+E.164>]
 *        [--daily-cap <n>] [--institute-daily-cap <n>]   < token
 * What is not given comes from the provider (#681): the number's account, the number as people
 * see it, and its messaging limit as the daily cap (250 when the provider does not say). On a
 * sender that exists, a value not given stays as it is stored.
 * Runs with the API gateway's environment (it is the gateway's own service and settings).
 */
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { AuditEmitter } from '@roviq/audit';
import { mkAdminCtx } from '@roviq/database';
import { AdminMessagingService } from '../admin/messaging/admin-messaging.service.ts';
import {
  runSenderApply,
  SENDER_APPLY_ORIGIN,
  SenderApplyUsageError,
  senderApplyRequest,
} from './sender-apply.runner.ts';

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      'number-id': { type: 'string' },
      'account-id': { type: 'string' },
      'display-number': { type: 'string' },
      'daily-cap': { type: 'string' },
      'institute-daily-cap': { type: 'string' },
    },
  });
  if (process.stdin.isTTY) {
    throw new SenderApplyUsageError('Pipe the access token on standard input');
  }
  const request = senderApplyRequest(values, await text(process.stdin));
  // Errors only: a log line of this process must never be mistaken for its one-line answer.
  // Loaded here: importing it checks the environment, which must not happen before the options.
  const { SenderApplyModule } = await import('./sender-apply.module.ts');
  const app = await NestFactory.createApplicationContext(SenderApplyModule, { logger: ['error'] });
  try {
    const result = await runSenderApply(
      {
        service: app.get(AdminMessagingService),
        audit: app.get(AuditEmitter),
        ctx: mkAdminCtx(SENDER_APPLY_ORIGIN),
      },
      request,
    );
    // The command's answer, not a log line.
    process.stdout.write(`${result.line}\n`);
    return result.ok ? 0 : 1;
  } finally {
    await app.close();
  }
}

/** The environment check's message names variables and rules, never a value. */
function isSettingsError(err: unknown): err is Error {
  return err instanceof Error && err.message.startsWith('Missing required environment variables');
}

main().then(
  (code) => process.exit(code),
  (err) => {
    // A usage refusal names the option and a settings refusal the variable; anything else is
    // reported by its class only, because an
    // error from the provider client or the database must not reach the terminal with its values.
    const message =
      err instanceof SenderApplyUsageError || isSettingsError(err)
        ? err.message
        : `sender-apply failed: ${err instanceof Error ? err.name : 'error'}`;
    process.stderr.write(`${message}\n`);
    process.exit(2);
  },
);
