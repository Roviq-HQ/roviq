import { describe, expect, it } from 'vitest';
import {
  describeDrift,
  entryTarget,
  globMatcher,
  isTestFile,
  type Manifest,
  moduleSpecifiers,
  ownerOf,
  planManifests,
  splitSpecifier,
  type WorkspacePackage,
  workspaceGlobs,
} from '../sync-workspace-packages';

describe('moduleSpecifiers', () => {
  it('finds static, type-only and side-effect imports and re-exports', () => {
    const source = [
      "import { a } from '@roviq/a';",
      "import type { B } from '@roviq/b';",
      "import '@roviq/c';",
      "export { d } from '@roviq/d/sub';",
      "export * from '@roviq/e';",
    ].join('\n');
    expect(moduleSpecifiers('x.ts', source)).toEqual([
      '@roviq/a',
      '@roviq/b',
      '@roviq/c',
      '@roviq/d/sub',
      '@roviq/e',
    ]);
  });

  it('finds dynamic imports, require, import types and vi module calls', () => {
    const source = [
      "const a = await import('@roviq/a');",
      "const b = require('@roviq/b');",
      "type C = typeof import('@roviq/c');",
      "vi.mock('@roviq/d', () => ({}));",
      "const e = await vi.importActual<typeof import('@roviq/e')>('@roviq/e');",
      "const f = require.resolve('@roviq/f');",
    ].join('\n');
    expect(moduleSpecifiers('x.ts', source).sort()).toEqual([
      '@roviq/a',
      '@roviq/b',
      '@roviq/c',
      '@roviq/d',
      '@roviq/e',
      '@roviq/e',
      '@roviq/f',
    ]);
  });

  it('ignores a specifier inside a string, a template or a comment', () => {
    const source = [
      'const text = \'import("@roviq/a").T\';',
      'const fixture = `import { x } from "@roviq/b";`;',
      "// import { c } from '@roviq/c';",
      "const list = ['next-intl', '@roviq/d'];",
    ].join('\n');
    expect(moduleSpecifiers('x.ts', source)).toEqual([]);
  });

  it('parses JSX in a .tsx file', () => {
    const source = "import { Button } from '@roviq/ui';\nexport const A = () => <Button />;";
    expect(moduleSpecifiers('a.tsx', source)).toEqual(['@roviq/ui']);
  });
});

describe('helpers', () => {
  it('splits a specifier into the package and the sub-path', () => {
    expect(splitSpecifier('@roviq/ui')).toEqual({ name: '@roviq/ui', subpath: '.' });
    expect(splitSpecifier('@roviq/ui/testing/testid-registry')).toEqual({
      name: '@roviq/ui',
      subpath: './testing/testid-registry',
    });
  });

  it('tells test files from run-time files', () => {
    expect(isTestFile('apps/a/src/x.spec.ts')).toBe(true);
    expect(isTestFile('apps/a/src/x.integration.spec.ts')).toBe(true);
    expect(isTestFile('apps/a/src/__tests__/helper.ts')).toBe(true);
    expect(isTestFile('libs/a/vitest.config.ts')).toBe(true);
    expect(isTestFile('libs/a/vitest.nats.config.ts')).toBe(true);
    expect(isTestFile('libs/ui/src/test-setup.ts')).toBe(true);
    expect(isTestFile('apps/a/src/x.service.ts')).toBe(false);
    expect(isTestFile('libs/testing/src/integration/index.ts')).toBe(false);
  });

  it('reads the package globs of pnpm-workspace.yaml', () => {
    const yaml = 'packages:\n  - "libs/**"\n  - apps/*\n  - scripts\n\nallowBuilds:\n  nx: true\n';
    expect(workspaceGlobs(yaml)).toEqual(['libs/**', 'apps/*', 'scripts']);
  });

  it('matches directories the way pnpm reads the globs', () => {
    const matches = globMatcher(['libs/**', 'apps/*', 'scripts']);
    expect(matches('libs/backend/casl')).toBe(true);
    expect(matches('apps/web')).toBe(true);
    expect(matches('apps/web/src')).toBe(false);
    expect(matches('scripts')).toBe(true);
    expect(matches('scripts/lib')).toBe(false);
    expect(matches('docs')).toBe(false);
  });

  it('gives a file to the deepest package above it', () => {
    const dirs = ['e2e/shared', 'libs/database', 'libs/database-extra'];
    expect(ownerOf('libs/database/src/a.ts', dirs)).toBe('libs/database');
    expect(ownerOf('libs/database-extra/src/a.ts', dirs)).toBe('libs/database-extra');
    expect(ownerOf('codegen.ts', dirs)).toBeUndefined();
  });

  it('finds the source file a sub-path names', () => {
    const files = new Set([
      'libs/ui/src/lib/utils.ts',
      'libs/ui/src/components/ui/button.tsx',
      'libs/db/src/schema/index.ts',
      'libs/db/src/seed/credentials.json',
    ]);
    const exists = (path: string) => files.has(path);
    expect(entryTarget('libs/ui', './lib/utils', undefined, exists)).toBe('./src/lib/utils.ts');
    expect(entryTarget('libs/ui', './components/ui/button', undefined, exists)).toBe(
      './src/components/ui/button.tsx',
    );
    expect(entryTarget('libs/db', './schema', undefined, exists)).toBe('./src/schema/index.ts');
    expect(
      entryTarget(
        'libs/db',
        './seed-credentials',
        { './seed-credentials': './src/seed/credentials.json' },
        exists,
      ),
    ).toBe('./src/seed/credentials.json');
    expect(entryTarget('libs/ui', './missing', undefined, exists)).toBeUndefined();
  });
});

describe('planManifests', () => {
  const lib = (dir: string, name: string, extra: Partial<Manifest> = {}): WorkspacePackage => ({
    dir,
    manifest: { name, version: '0.0.1', private: true, ...extra },
  });
  const app: WorkspacePackage = { dir: 'apps/api', manifest: { name: 'api', private: true } };
  const files = new Set([
    'libs/a/src/index.ts',
    'libs/a/src/sub/index.ts',
    'libs/b/src/index.ts',
    'libs/t/src/index.ts',
  ]);
  const exists = (path: string) => files.has(path);

  it('lists a library used at run time in dependencies and one used only by specs in devDependencies', () => {
    const plan = planManifests(
      [app, lib('libs/a', '@roviq/a'), lib('libs/t', '@roviq/t')],
      [
        { file: 'apps/api/src/main.ts', specifier: '@roviq/a' },
        { file: 'apps/api/src/main.spec.ts', specifier: '@roviq/a' },
        { file: 'apps/api/src/__tests__/x.integration.spec.ts', specifier: '@roviq/t' },
      ],
      exists,
    );
    expect(plan.errors).toEqual([]);
    expect(plan.manifests.get('apps/api')).toEqual({
      name: 'api',
      private: true,
      dependencies: { '@roviq/a': 'workspace:*' },
      devDependencies: { '@roviq/t': 'workspace:*' },
    });
  });

  it('keeps third-party dependencies and drops a library nothing imports', () => {
    const plan = planManifests(
      [
        lib('libs/a', '@roviq/a', {
          dependencies: { tslib: '^2.0.0', '@roviq/b': 'workspace:*' },
        }),
        lib('libs/b', '@roviq/b'),
      ],
      [],
      exists,
    );
    expect(plan.manifests.get('libs/a')?.dependencies).toEqual({ tslib: '^2.0.0' });
  });

  it('lists the main entry, every sub-path in use and package.json, and drops main and types', () => {
    const plan = planManifests(
      [
        app,
        lib('libs/a', '@roviq/a', {
          main: './src/index.js',
          types: './src/index.d.ts',
          exports: { '.': './src/index.ts', './*': './src/*' },
        }),
      ],
      [{ file: 'apps/api/src/main.ts', specifier: '@roviq/a/sub' }],
      exists,
    );
    const manifest = plan.manifests.get('libs/a');
    expect(manifest?.exports).toEqual({
      '.': './src/index.ts',
      './sub': './src/sub/index.ts',
      './package.json': './package.json',
    });
    expect(Object.keys(manifest ?? {})).toEqual(['name', 'version', 'private', 'exports']);
  });

  it('reports an import no package serves, outside every package, or with no source file', () => {
    const plan = planManifests(
      [app, lib('libs/a', '@roviq/a')],
      [
        { file: 'apps/api/src/main.ts', specifier: '@roviq/nope' },
        { file: 'codegen.ts', specifier: '@roviq/a' },
        { file: 'apps/api/src/main.ts', specifier: '@roviq/a/missing' },
      ],
      exists,
    );
    expect(plan.errors).toEqual([
      'apps/api/src/main.ts: imports @roviq/nope, but no workspace package is named @roviq/nope',
      'codegen.ts: imports @roviq/a from outside every workspace package; the root package lists no @roviq library',
      '@roviq/a/missing: no source file under libs/a/src serves this import',
    ]);
  });

  it('does not make a library depend on itself', () => {
    const plan = planManifests(
      [lib('libs/a', '@roviq/a')],
      [{ file: 'libs/a/src/x.spec.ts', specifier: '@roviq/a/sub' }],
      exists,
    );
    expect(plan.manifests.get('libs/a')).not.toHaveProperty('devDependencies');
    expect(plan.manifests.get('libs/a')?.exports).toHaveProperty('./sub');
  });
});

describe('describeDrift', () => {
  it('names each undeclared import, unused entry and missing exports entry', () => {
    const current: Manifest = {
      name: '@roviq/a',
      main: './src/index.js',
      exports: { '.': './src/index.ts', './old': './src/old.ts' },
      dependencies: { '@roviq/gone': 'workspace:*' },
    };
    const planned: Manifest = {
      name: '@roviq/a',
      exports: { '.': './src/index.ts', './new': './src/new.ts' },
      dependencies: { '@roviq/b': 'workspace:*' },
    };
    expect(describeDrift('libs/a', current, planned)).toEqual([
      'libs/a: imports @roviq/b but does not list it in dependencies',
      'libs/a: lists @roviq/gone in dependencies but does not import it there',
      'libs/a: exports has no "./new": "./src/new.ts" entry',
      'libs/a: exports lists "./old", which nothing imports',
      'libs/a: "main" is set; exports is the one list of entries',
    ]);
  });
});
