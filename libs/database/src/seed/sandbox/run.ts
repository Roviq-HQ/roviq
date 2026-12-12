// `pnpm sandbox:create`: the password exists in this process and, once, in the --password-file
// or on the operator's terminal. It is never returned in a message, logged or stored elsewhere.
import { unlink } from 'node:fs/promises';
import type { DrizzleDB } from '../../providers.ts';
import { generateReviewPassword } from '../review/run.ts';
import { SecretFileExistsError, writeNewSecretFile } from '../secret-file.ts';
import { SANDBOX_ROLES, sandboxUsername } from './data.ts';
import {
  resetSandboxInstitute,
  SandboxInstituteError,
  type SandboxInstituteKey,
  sandboxInstituteExists,
  seedSandboxInstitute,
} from './index.ts';

export { SandboxInstituteError } from './index.ts';

/** Where the one password of the sign-in accounts goes. */
export type PasswordOutput =
  | { kind: 'file'; path: string }
  /** Written once to the operator's terminal; never to a pipe or a log. */
  | { kind: 'terminal'; write: (text: string) => void };

export interface SandboxRun {
  db: DrizzleDB;
  /** `SANDBOX_INSTITUTE` from the command, a fresh one per spec run. */
  institute: SandboxInstituteKey;
  /** YYYY-MM-DD: `reviewToday()` from the command, a fixed day in the spec. */
  today: string;
}

/** The sign-in accounts, one per default role. */
export function sandboxUsernames(key: SandboxInstituteKey): string[] {
  return SANDBOX_ROLES.map((role) => sandboxUsername(key.usernamePrefix, role));
}

export async function runSandboxCreate(
  run: SandboxRun & { password: PasswordOutput },
): Promise<string> {
  const exists =
    'The sandbox institute already exists; nothing changed. Use --reset to start it again.';
  // Before the file: a second run with the same --password-file leaves that file alone.
  if (await sandboxInstituteExists(run.db, run.institute)) return exists;
  const password = generateReviewPassword();
  const output = run.password;
  if (output.kind === 'file') await writeNewFile(output.path, password);
  let created = false;
  try {
    created =
      (await seedSandboxInstitute(run.db, run.institute, password, run.today)).kind === 'created';
  } finally {
    if (!created && output.kind === 'file') await unlink(output.path);
  }
  if (!created) return exists;
  const accounts = `Accounts: ${sandboxUsernames(run.institute).join(', ')}.`;
  if (output.kind === 'file') {
    return `Created the sandbox institute. ${accounts} The password of every account is in ${output.path}.`;
  }
  output.write(`Password of every sandbox account (shown once, not stored): ${password}\n`);
  return `Created the sandbox institute. ${accounts}`;
}

export async function runSandboxReset(run: SandboxRun): Promise<string> {
  await resetSandboxInstitute(run.db, run.institute, run.today);
  return 'The sandbox institute was started again: the old one is deleted with the people it made up, the sign-in accounts keep their passwords and were signed out.';
}

/** A file that exists is refused with what to do about it. */
async function writeNewFile(path: string, password: string): Promise<void> {
  try {
    await writeNewSecretFile(path, password);
  } catch (error) {
    if (error instanceof SecretFileExistsError) {
      throw new SandboxInstituteError(`${path} exists; it is never overwritten. Remove it first.`);
    }
    throw error;
  }
}
