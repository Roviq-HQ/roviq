/**
 * `pnpm admin:create --password-file` (#678) against a database that already has a platform
 * admin (the seed's): the command changes nothing and leaves no password behind.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, '../../../..');
const SUPERUSER_URL =
  process.env.DATABASE_URL_TEST_MIGRATE ?? 'postgresql://roviq:roviq_dev@localhost:5434/roviq_test';

async function adminCreate(passwordFile: string) {
  try {
    const { stdout, stderr } = await run(
      'pnpm',
      [
        'run',
        '--silent',
        'admin:create',
        '--username',
        'spec-first-admin',
        '--email',
        'spec-first-admin@example.com',
        '--password-file',
        passwordFile,
      ],
      { cwd: ROOT, env: { ...process.env, DATABASE_URL_MIGRATE: SUPERUSER_URL } },
    );
    return { code: 0, stdout, stderr };
  } catch (err) {
    const failed = err as { code?: number; stdout?: string; stderr?: string };
    return { code: failed.code ?? 1, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' };
  }
}

describe('admin:create --password-file (integration)', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'admin-create-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('should create nothing and leave no file when a platform admin exists', async () => {
    const file = path.join(dir, 'first-admin-password');

    const result = await adminCreate(file);

    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe('A platform admin already exists; nothing created.');
    await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
  }, 60_000);

  it('should refuse a file that exists and leave it as it was', async () => {
    const file = path.join(dir, 'kept');
    await writeFile(file, 'kept\n', { mode: 0o600 });

    const result = await adminCreate(file);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${file} exists; it is never overwritten. Remove it first.`);
    expect(await readFile(file, 'utf8')).toBe('kept\n');
  }, 60_000);
});
