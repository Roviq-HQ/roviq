import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compiledTarget, rewriteDistManifests, rewriteManifest } from '../dist-manifests';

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
});
