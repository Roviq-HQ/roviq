import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Both libraries are imported by the web app and the mobile app as well as the server. One
// import of a server framework here puts that framework into every client bundle.
const SHARED = resolve(import.meta.dirname, '../../..');
const TEST_FILE = /(?:^|\/)__tests__\/|\.spec\.ts$/;
// An import or export statement at the start of a line, or a dynamic import; never text in a comment.
const SPECIFIER =
  /^(?:import|export)\s(?:[^;'"]*?\sfrom\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gm;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => !TEST_FILE.test(file));
}

function packagesImportedBy(library: string): string[] {
  const packages = new Set<string>();
  for (const file of sourceFiles(join(SHARED, library, 'src'))) {
    for (const [, statement, dynamic] of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
      const specifier = statement ?? dynamic;
      if (specifier === undefined || specifier.startsWith('.')) continue;
      const [scope, name] = specifier.split('/');
      packages.add(scope?.startsWith('@') ? `${scope}/${name}` : (scope ?? specifier));
    }
  }
  return [...packages].sort();
}

describe('the libraries every client imports', () => {
  it('should let common-types import only packages that load in a browser and on a phone', () => {
    expect(packagesImportedBy('common-types')).toEqual(['@casl/ability', 'zod']);
  });

  it('should let domain import no package at all', () => {
    expect(packagesImportedBy('domain')).toEqual([]);
  });
});
