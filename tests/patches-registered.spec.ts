import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The list has one home, `pnpm.patchedDependencies` in package.json. With a second list in
// pnpm-workspace.yaml, `pnpm patch-commit` dropped an entry: the patch file stayed, pnpm stopped
// applying it, and nothing failed until the patched tool ran.
const packageJson: { pnpm: { patchedDependencies: Record<string, string> } } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);
const workspaceYaml = readFileSync(new URL('../pnpm-workspace.yaml', import.meta.url), 'utf8');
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

  it('should keep no second list in pnpm-workspace.yaml', () => {
    expect(workspaceYaml).not.toMatch(/^patchedDependencies:/m);
  });

  it.each(patchFiles)('should have %s in the lockfile', (path) => {
    expect(lockfile).toContain(`path: ${path}\n`);
  });
});
