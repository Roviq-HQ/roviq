import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// `import type` is erased, so it loads nothing.
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;
const DYNAMIC_IMPORT = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Every package the preload loads at run time, with the file that imports it. */
function packagesLoadedFrom(entry: string): Map<string, string> {
  const packages = new Map<string, string>();
  const seen = new Set<string>();
  const queue = [resolve(SRC, entry)];
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const pattern of [IMPORT, DYNAMIC_IMPORT]) {
      for (const [, specifier] of source.matchAll(pattern)) {
        if (specifier.startsWith('.')) queue.push(resolve(dirname(file), specifier));
        else packages.set(specifier, file.slice(SRC.length + 1));
      }
    }
  }
  return packages;
}

describe('the telemetry preload', () => {
  // The SDK patches a package when the app loads it. One that the preload itself loaded first
  // (pino, through a helper file) is never patched: its logs are not exported and carry no
  // trace id, with no error anywhere.
  it('loads only Node, the OpenTelemetry SDK and the import hook before the SDK starts', () => {
    const packages = packagesLoadedFrom('init-telemetry.ts');
    const others = [...packages].filter(
      ([name]) =>
        !name.startsWith('node:') &&
        !name.startsWith('@opentelemetry/') &&
        name !== 'import-in-the-middle',
    );

    expect(others).toEqual([]);
    expect([...packages.keys()]).toContain('@opentelemetry/sdk-node');
  });
});
