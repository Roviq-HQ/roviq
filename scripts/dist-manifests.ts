// Run after the backend build (`pnpm build:backend`): points every built library's
// package.json at its compiled output.
//
// A library's manifest names its source (`"exports": { ".": "./src/index.ts" }`), and the build
// copies it into `dist/libs/<name>/` unchanged, where no `.ts` file exists. This rewrites each
// `exports`, `main` and `types` target to the emitted file (`.js`, or `.d.ts` under `types`),
// then fails if any target is missing, so the built apps never start with a library that cannot
// load. Plain Node runs it (type stripping), so a build image needs no TypeScript runner.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

type ExportTarget = string | { [condition: string]: ExportTarget };

interface DistManifest {
  name?: string;
  main?: string;
  types?: string;
  exports?: Record<string, ExportTarget>;
  [field: string]: unknown;
}

const SOURCE_EXTENSION = /\.(?:ts|tsx|mts|cts)$/;
const DECLARATION = /\.d\.[cm]?ts$/;

/** `./src/index.ts` → `./src/index.js`; `.d.ts` when `declaration`. Other targets stay. */
export function compiledTarget(target: string, declaration: boolean): string {
  if (DECLARATION.test(target) || !SOURCE_EXTENSION.test(target)) return target;
  const stem = target.replace(SOURCE_EXTENSION, '');
  return declaration ? `${stem}.d.ts` : `${stem}.js`;
}

function rewriteTarget(target: ExportTarget, declaration: boolean): ExportTarget {
  if (typeof target === 'string') return compiledTarget(target, declaration);
  return Object.fromEntries(
    Object.entries(target).map(([condition, nested]) => [
      condition,
      rewriteTarget(nested, declaration || condition === 'types'),
    ]),
  );
}

/** The manifest of a built library, every entry pointing at the compiled file. */
export function rewriteManifest(manifest: DistManifest): DistManifest {
  const next: DistManifest = { ...manifest };
  if (manifest.main !== undefined) next.main = compiledTarget(manifest.main, false);
  if (manifest.types !== undefined) next.types = compiledTarget(manifest.types, true);
  if (manifest.exports !== undefined) {
    next.exports = Object.fromEntries(
      Object.entries(manifest.exports).map(([subpath, target]) => [
        subpath,
        rewriteTarget(target, false),
      ]),
    );
  }
  return next;
}

/** Every file a manifest points at, with the field that names it. */
export function manifestTargets(manifest: DistManifest): { field: string; target: string }[] {
  const targets: { field: string; target: string }[] = [];
  const collect = (field: string, target: ExportTarget): void => {
    if (typeof target === 'string') targets.push({ field, target });
    else
      for (const [condition, nested] of Object.entries(target))
        collect(`${field}.${condition}`, nested);
  };
  if (manifest.main !== undefined) collect('main', manifest.main);
  if (manifest.types !== undefined) collect('types', manifest.types);
  for (const [subpath, target] of Object.entries(manifest.exports ?? {})) {
    collect(`exports["${subpath}"]`, target);
  }
  return targets;
}

/** Rewrites every `<distLibs>/*\/package.json`; returns the targets that do not exist. */
export function rewriteDistManifests(distLibs: string): { libraries: number; missing: string[] } {
  const missing: string[] = [];
  let libraries = 0;
  for (const entry of readdirSync(distLibs, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = join(distLibs, entry.name, 'package.json');
    if (!existsSync(manifestPath)) continue;
    const manifest: DistManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const rewritten = rewriteManifest(manifest);
    writeFileSync(manifestPath, `${JSON.stringify(rewritten, null, 2)}\n`);
    libraries += 1;
    for (const { field, target } of manifestTargets(rewritten)) {
      if (target.includes('*')) {
        missing.push(`${manifestPath}: ${field} is a pattern (${target}); list each entry`);
      } else if (!existsSync(join(distLibs, entry.name, ...posix.normalize(target).split('/')))) {
        missing.push(`${manifestPath}: ${field} → ${target} does not exist`);
      }
    }
  }
  return { libraries, missing };
}

function main(): number {
  const distLibs = join(process.cwd(), 'dist', 'libs');
  if (!existsSync(distLibs)) {
    process.stderr.write(`dist-manifests — ${distLibs} does not exist; build the backend first.\n`);
    return 1;
  }
  const { libraries, missing } = rewriteDistManifests(distLibs);
  if (missing.length > 0) {
    process.stderr.write(
      `dist-manifests — ${missing.length} entr${missing.length === 1 ? 'y points' : 'ies point'} at no built file:\n\n` +
        `${missing.map((line) => `  ${line}`).join('\n')}\n\n` +
        'A library entry the build did not emit cannot load in the built apps.\n',
    );
    return 1;
  }
  process.stdout.write(
    `dist-manifests — ${libraries} built librar${libraries === 1 ? 'y' : 'ies'} point at their compiled files.\n`,
  );
  return 0;
}

if (process.argv[1]?.endsWith('dist-manifests.ts')) {
  process.exit(main());
}
