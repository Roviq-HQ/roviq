import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import SEED_CREDENTIALS from '../../libs/database/src/seed/credentials.json';

const WEB_SRC = join(import.meta.dirname, '../../apps/web/src');
const DEV_ONLY = ['components/auth/dev-credentials.tsx', 'components/auth/dev-quick-login.tsx'];

const sources = readdirSync(WEB_SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
  .map((file) => ({
    file: relative('.', file).replaceAll('\\', '/'),
    text: readFileSync(join(WEB_SRC, file), 'utf8'),
  }));

describe('seeded passwords stay out of a production web bundle', () => {
  it('should read them in the dev-only components alone', () => {
    const readers = sources.filter(({ text }) => text.includes('@roviq/database/seed'));
    expect(readers.map(({ file }) => file).sort()).toEqual(DEV_ONLY);
  });

  it('should load those components only in the branch a production build drops', () => {
    const users = sources.filter(({ text }) => /auth\/dev-(credentials|quick-login)'/.test(text));
    expect(users).toHaveLength(3);
    for (const { file, text } of users) {
      expect(text, file).toMatch(
        /process\.env\.NODE_ENV === 'production'\s*\? null\s*: dynamic\(\(\) => import\('@web\/components\/auth\/dev-/,
      );
      expect(text, file).not.toMatch(/from '@web\/components\/auth\/dev-/);
    }
  });

  it('should write none of them out in the source', () => {
    const passwords = [...new Set(Object.values(SEED_CREDENTIALS).map(({ password }) => password))];
    const literal = sources.filter(({ text }) =>
      passwords.some((password) => text.includes(password)),
    );
    expect(literal.map(({ file }) => file)).toEqual([]);
  });
});
