import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compiledTarget,
  linkDistLibraries,
  rewriteDistManifests,
  rewriteManifest,
  unresolvedRelativeImports,
} from '../dist-manifests';

describe('compiledTarget', () => {
  it('names the emitted JavaScript, or the declaration under types', () => {
    expect(compiledTarget('./src/index.ts', false)).toBe('./src/index.js');
    expect(compiledTarget('./src/index.ts', true)).toBe('./src/index.d.ts');
    expect(compiledTarget('./src/view.tsx', false)).toBe('./src/view.js');
  });

  it('leaves JSON, JavaScript and declaration targets as they are', () => {
    expect(compiledTarget('./src/seed/credentials.json', false)).toBe(
      './src/seed/credentials.json',
    );
    expect(compiledTarget('./package.json', false)).toBe('./package.json');
    expect(compiledTarget('./src/index.js', false)).toBe('./src/index.js');
    expect(compiledTarget('./src/index.d.ts', true)).toBe('./src/index.d.ts');
  });
});

describe('rewriteManifest', () => {
  it('rewrites exports, main and types, and a types condition to a declaration', () => {
    expect(
      rewriteManifest({
        name: '@roviq/a',
        main: './src/index.ts',
        types: './src/index.ts',
        exports: {
          '.': { types: './src/index.ts', default: './src/index.ts' },
          './schema': './src/schema/index.ts',
          './package.json': './package.json',
        },
        dependencies: { tslib: '^2.0.0' },
      }),
    ).toEqual({
      name: '@roviq/a',
      main: './src/index.js',
      types: './src/index.d.ts',
      exports: {
        '.': { types: './src/index.d.ts', default: './src/index.js' },
        './schema': './src/schema/index.js',
        './package.json': './package.json',
      },
      dependencies: { tslib: '^2.0.0' },
    });
  });
});

describe('rewriteDistManifests', () => {
  let distLibs: string;

  const write = (rel: string, text: string): void => {
    const full = join(distLibs, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };

  beforeEach(() => {
    distLibs = mkdtempSync(join(tmpdir(), 'dist-libs-'));
  });

  afterEach(() => {
    rmSync(distLibs, { recursive: true, force: true });
  });

  it('rewrites every library and reports nothing missing when the build emitted every entry', () => {
    write(
      'a/package.json',
      JSON.stringify({
        name: '@roviq/a',
        exports: { '.': './src/index.ts', './package.json': './package.json' },
      }),
    );
    write('a/src/index.js', '');

    expect(rewriteDistManifests(distLibs)).toEqual({ libraries: 1, missing: [] });
    expect(JSON.parse(readFileSync(join(distLibs, 'a/package.json'), 'utf8')).exports).toEqual({
      '.': './src/index.js',
      './package.json': './package.json',
    });
  });

  it('reports an entry the build did not emit and a pattern entry', () => {
    write(
      'b/package.json',
      JSON.stringify({ name: '@roviq/b', exports: { '.': './src/index.ts', './*': './src/*' } }),
    );

    const { missing } = rewriteDistManifests(distLibs);

    expect(missing).toEqual([
      `${join(distLibs, 'b/package.json')}: exports["."] → ./src/index.js does not exist`,
      `${join(distLibs, 'b/package.json')}: exports["./*"] is a pattern (./src/*); list each entry`,
    ]);
  });

  it('reports a library whose name is not @roviq/<folder>', () => {
    write('c/package.json', JSON.stringify({ name: '@roviq/other', exports: {} }));

    expect(rewriteDistManifests(distLibs).missing).toEqual([
      `${join(distLibs, 'c/package.json')}: name @roviq/other is not @roviq/c, the name dist/node_modules/@roviq gives this folder`,
    ]);
  });
});

describe('linkDistLibraries', () => {
  let dist: string;

  beforeEach(() => {
    dist = mkdtempSync(join(tmpdir(), 'dist-'));
    mkdirSync(join(dist, 'libs/a/src'), { recursive: true });
    writeFileSync(join(dist, 'libs/a/src/index.js'), '');
  });

  afterEach(() => {
    rmSync(dist, { recursive: true, force: true });
  });

  it('links node_modules/@roviq to libs with a relative link', () => {
    linkDistLibraries(dist);

    expect(readlinkSync(join(dist, 'node_modules/@roviq'))).toBe('../libs');
    expect(realpathSync(join(dist, 'node_modules/@roviq/a/src/index.js'))).toBe(
      realpathSync(join(dist, 'libs/a/src/index.js')),
    );
  });

  it('replaces a link that is already there, also a dangling one', () => {
    mkdirSync(join(dist, 'node_modules'));
    symlinkSync('/nowhere', join(dist, 'node_modules/@roviq'));

    linkDistLibraries(dist);
    linkDistLibraries(dist);

    expect(readlinkSync(join(dist, 'node_modules/@roviq'))).toBe('../libs');
  });
});

describe('unresolvedRelativeImports', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dist-js-'));
    mkdirSync(join(dir, 'src/lib'), { recursive: true });
    writeFileSync(join(dir, 'src/lib/a.js'), '');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('accepts static, side-effect, re-export and dynamic imports of emitted files', () => {
    writeFileSync(
      join(dir, 'src/index.js'),
      [
        "import { a } from './lib/a.js';",
        "import './lib/a.js';",
        'export * from "./lib/a.js";',
        "const lazy = () => import('./lib/a.js');",
      ].join('\n'),
    );

    expect(unresolvedRelativeImports(dir)).toEqual([]);
  });

  it('reports a specifier the compiler left pointing at source', () => {
    writeFileSync(
      join(dir, 'src/index.js'),
      "const lazy = async () => { const { a } = await import('./lib/a.ts'); };",
    );

    expect(unresolvedRelativeImports(dir)).toEqual([`${join(dir, 'src/index.js')}: ./lib/a.ts`]);
  });
});
