/**
 * Creates the sandbox institute (#698) on a database that has the essential seed: a test
 * institute where the team tries features and real messages, with one account per default role.
 * The accounts share one random password, written only to the --password-file (mode 600, never
 * overwritten) or, without one, shown once on the terminal. Does nothing when the sandbox
 * exists; --reset deletes it and builds a new one for the same accounts and passwords.
 *
 * Usage: pnpm sandbox:create [--password-file <path>]
 *        pnpm sandbox:create --reset
 * Needs DATABASE_URL_MIGRATE (the owner role): it writes before any request context exists.
 */
import { parseArgs } from 'node:util';
import { Pool } from 'pg';
import { createDrizzleDb } from '../libs/database/src/providers';
import {
  type PasswordOutput,
  reviewToday,
  runSandboxCreate,
  runSandboxReset,
  SANDBOX_INSTITUTE,
  SandboxInstituteError,
} from '../libs/database/src/seed';

const { values } = parseArgs({
  options: {
    'password-file': { type: 'string' },
    reset: { type: 'boolean', default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const reset = values.reset ?? false;
if (reset && values['password-file'])
  fail('--reset keeps the passwords; it takes no --password-file');

function passwordOutput(): PasswordOutput {
  const path = values['password-file'];
  if (path) return { kind: 'file', path };
  // Never into a pipe or a file the shell redirects to: a log would keep it.
  if (!process.stdout.isTTY)
    fail('Give --password-file, or run in a terminal to see the password once');
  return { kind: 'terminal', write: (text) => process.stdout.write(text) };
}

const password = reset ? null : passwordOutput();
const connectionString =
  process.env.DATABASE_URL_MIGRATE ?? fail('DATABASE_URL_MIGRATE is not set');

async function main(): Promise<void> {
  const pool = new Pool({ connectionString });
  const db = createDrizzleDb(pool);
  const run = { db, institute: SANDBOX_INSTITUTE, today: reviewToday() };
  try {
    console.info(
      password === null ? await runSandboxReset(run) : await runSandboxCreate({ ...run, password }),
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  // A refusal says what to do; anything else is a failure whose error holds no password.
  if (err instanceof SandboxInstituteError) fail(err.message);
  console.error('sandbox-institute-create failed:', err);
  process.exit(1);
});
