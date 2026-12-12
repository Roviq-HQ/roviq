/**
 * Creates the demo institute and its teacher account for app store review (#672) on a database
 * that has the essential seed. The teacher's password is random and is written only to the
 * --password-file (mode 600, never overwritten); it is never printed. Does nothing when the demo
 * institute exists; --rotate-password gives the teacher a new password and replaces the file.
 * --refresh-data adds to the existing demo institute the demo data a newer seed has (finished
 * class tests); it needs neither --username nor --password-file and touches no password.
 *
 * Usage: pnpm exec tsx scripts/review-account-create.ts --username <roviq id>
 *        --password-file <path> [--rotate-password]
 *        pnpm exec tsx scripts/review-account-create.ts --refresh-data
 * Needs DATABASE_URL_MIGRATE (the owner role): it writes before any request context exists.
 */
import { parseArgs } from 'node:util';
import { Pool } from 'pg';
import { createDrizzleDb } from '../libs/database/src/providers';
import {
  REVIEW_INSTITUTE,
  ReviewAccountError,
  reviewToday,
  runReviewAccount,
  runReviewRefresh,
} from '../libs/database/src/seed';

const { values } = parseArgs({
  options: {
    username: { type: 'string' },
    'password-file': { type: 'string' },
    'rotate-password': { type: 'boolean', default: false },
    'refresh-data': { type: 'boolean', default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const refresh = values['refresh-data'] ?? false;
if (refresh && values['rotate-password'])
  fail('--refresh-data and --rotate-password are separate runs');
// The operator's wrapper passes both on every run; a refresh reads neither.
const account = refresh
  ? null
  : {
      username: values.username ?? fail('--username is required'),
      passwordFile: values['password-file'] ?? fail('--password-file is required'),
    };
const connectionString =
  process.env.DATABASE_URL_MIGRATE ?? fail('DATABASE_URL_MIGRATE is not set');

async function main(): Promise<void> {
  const pool = new Pool({ connectionString });
  const db = createDrizzleDb(pool);
  try {
    if (account === null) {
      console.info(
        await runReviewRefresh({ db, institute: REVIEW_INSTITUTE, today: reviewToday() }),
      );
      return;
    }
    console.info(
      await runReviewAccount({
        db,
        institute: REVIEW_INSTITUTE,
        username: account.username,
        passwordFile: account.passwordFile,
        rotate: values['rotate-password'] ?? false,
        today: reviewToday(),
      }),
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  // A refusal says what to do; anything else is a failure whose error holds no password.
  if (err instanceof ReviewAccountError) fail(err.message);
  console.error('review-account-create failed:', err);
  process.exit(1);
});
