import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type Manifest = { devDependencies: Record<string, string> };
const read = (path: string): Manifest =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

// `next build` runs the `tsc` of the package apps/web resolves as `typescript`; every
// `typecheck` target runs the root `typescript-7`. Two versions would check the web app twice,
// differently.
describe('web app TypeScript version', () => {
  it('should be the version the typecheck targets use', () => {
    const root = read('../package.json').devDependencies['typescript-7'];
    const web = read('../apps/web/package.json').devDependencies.typescript;

    expect(root).toMatch(/^npm:typescript@7\./);
    expect(web).toBe(root);
  });
});
