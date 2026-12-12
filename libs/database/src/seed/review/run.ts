// `pnpm review:create`: the password exists in this process and in the --password-file only.
// It is never returned, printed or logged; the messages returned here hold no secret.
import { randomBytes } from 'node:crypto';
import { rename, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { DrizzleDB } from '../../providers.ts';
import { SecretFileExistsError, writeNewSecretFile } from '../secret-file.ts';
import {
  ReviewAccountError,
  type ReviewInstituteKey,
  refreshReviewData,
  reviewInstituteExists,
  rotateReviewTeacherPassword,
  seedReviewInstitute,
} from './index.ts';

export { ReviewAccountError } from './index.ts';

/** 32 base64url characters: 192 bits from the operating system's random source. */
export function generateReviewPassword(): string {
  return randomBytes(24).toString('base64url');
}

/** Today in the demo institute's time zone (Asia/Kolkata, the default), as YYYY-MM-DD. */
export function reviewToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
}

const USERNAME = /^[a-z0-9][a-z0-9._-]{2,39}$/;

export interface ReviewAccountRun {
  db: DrizzleDB;
  /** `REVIEW_INSTITUTE` from the command. */
  institute: ReviewInstituteKey;
  username: string;
  /** Created with mode 600; an existing file is refused unless `rotate`. */
  passwordFile: string;
  rotate: boolean;
  /** YYYY-MM-DD: `reviewToday()` from the command, a fixed day in the spec. */
  today: string;
}

export async function runReviewAccount(run: ReviewAccountRun): Promise<string> {
  if (!USERNAME.test(run.username)) {
    throw new ReviewAccountError(
      '--username must be 3 to 40 lower-case letters, digits, dots, dashes or underscores',
    );
  }
  return run.rotate ? rotate(run) : create(run);
}

/**
 * `--refresh-data`: completes an existing demo institute with what a newer seed adds. No
 * password is read, made or written.
 */
export async function runReviewRefresh(run: {
  db: DrizzleDB;
  institute: ReviewInstituteKey;
  today: string;
}): Promise<string> {
  const added = await refreshReviewData(run.db, run.institute, run.today);
  return added.length === 0
    ? 'The demo institute has all the demo data; nothing changed.'
    : `Added to the demo institute: ${added.join(', ')}.`;
}

/**
 * The file is written before the transaction, so a password that is set is always on disk; it is
 * removed again when nothing was created.
 */
async function create(run: ReviewAccountRun): Promise<string> {
  const exists =
    'The demo institute already exists; nothing changed. Use --rotate-password for a new password.';
  // Before the file: a second run with the same --password-file leaves that file alone.
  if (await reviewInstituteExists(run.db, run.institute)) return exists;
  const password = generateReviewPassword();
  await writeNewFile(run.passwordFile, password);
  let created = false;
  try {
    const result = await seedReviewInstitute(
      run.db,
      run.institute,
      {
        username: run.username,
        password,
      },
      run.today,
    );
    created = result.kind === 'created';
  } finally {
    if (!created) await unlink(run.passwordFile);
  }
  if (!created) return exists;
  return `Created the demo institute and teacher "${run.username}". The password is in ${run.passwordFile}.`;
}

/** The new password goes to a file beside the target, which replaces it only after the commit. */
async function rotate(run: ReviewAccountRun): Promise<string> {
  const password = generateReviewPassword();
  const temporary = join(
    dirname(run.passwordFile),
    `.${basename(run.passwordFile)}.${randomBytes(6).toString('hex')}.tmp`,
  );
  await writeNewFile(temporary, password);
  let rotated = false;
  try {
    rotated = await rotateReviewTeacherPassword(run.db, run.institute, {
      username: run.username,
      password,
    });
  } finally {
    if (!rotated) await unlink(temporary);
  }
  if (!rotated) {
    throw new ReviewAccountError(
      `The demo institute has no teacher "${run.username}"; nothing changed.`,
    );
  }
  try {
    await rename(temporary, run.passwordFile);
  } catch (error) {
    throw new ReviewAccountError(
      `The password was changed but could not replace ${run.passwordFile}; it is in ${temporary}`,
      { cause: error },
    );
  }
  return `New password for "${run.username}" is in ${run.passwordFile}; earlier sessions are ended.`;
}

/** A file that exists is refused with what to do about it. */
async function writeNewFile(path: string, password: string): Promise<void> {
  try {
    await writeNewSecretFile(path, password);
  } catch (error) {
    if (error instanceof SecretFileExistsError) {
      throw new ReviewAccountError(
        `${path} exists; it is never overwritten. Remove it, or use --rotate-password.`,
      );
    }
    throw error;
  }
}
