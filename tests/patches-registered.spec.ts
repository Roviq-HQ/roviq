import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// `pnpm patch-commit` rewrites the list and can drop an entry: the patch file stays, pnpm stops
// applying it, and nothing fails until the patched tool runs.
const packageJson: { pnpm: { patchedDependencies: Record<string, string> } } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);
const lockfile = readFileSync(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8');
const patchFiles = readdirSync(new URL('../patches', import.meta.url))
  .filter((file) => file.endsWith('.patch'))
  .map((file) => `patches/${file}`)
  .sort();

describe('dependency patches', () => {
  it('should register every file in patches/ in package.json', () => {
    const registered = Object.values(packageJson.pnpm.patchedDependencies).sort();

    expect(registered).toEqual(patchFiles);
  });

  it.each(patchFiles)('should have %s in the lockfile', (path) => {
    expect(lockfile).toContain(`path: ${path}\n`);
  });
});
