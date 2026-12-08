/**
 * Fails on a path that names its portal (`/admin/…`, `/reseller/…`, `/institute/…`) in a string of
 * the web app, its messages or the frontend libraries. The host decides the portal, and the middleware adds it;
 * a prefixed path only costs a redirect. Rule: docs/frontend.md -> "Links".
 *
 * Usage: pnpm check:scope-hrefs
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = ['apps/web/src', 'libs/frontend', 'apps/web/messages'];
/** The files that own the rule itself: they read the prefix, they do not link with it. */
const OWNERS = new Set(['apps/web/src/middleware.ts']);
// After the quote (with or without a locale) or after any `${…}`.
const PREFIXED_PATH =
  /(?:['"`]\/(?:(?:en|hi)\/)?|\$\{[^}]*\}\/)(admin|reseller|institute)(?=[/'"`?#])/;
/** Copy puts a path anywhere in a sentence or a link tag, not only at its start. */
const PREFIXED_PATH_IN_COPY =
  /(?:^|[\s"'(>=])\/(?:(?:en|hi)\/)?(admin|reseller|institute)(?=[/\s"'`?#<.,)]|$)/;

export interface ScopeHref {
  file: string;
  line: number;
  text: string;
}

export function findScopeHrefs(file: string, source: string): ScopeHref[] {
  if (OWNERS.has(file)) return [];
  const prefixed = file.endsWith('.json') ? PREFIXED_PATH_IN_COPY : PREFIXED_PATH;
  return source.split('\n').flatMap((text, index) => {
    // A comment may name the path a file is served from.
    if (/^\s*(\/\/|\*|\/\*)/.test(text)) return [];
    return prefixed.test(text) ? [{ file, line: index + 1, text: text.trim() }] : [];
  });
}

/** Every file under `root`. A package's `node_modules` holds links to other packages, which link back. */
function walk(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(path);
    return entry.isFile() ? [path] : [];
  });
}

function sourceFiles(root: string): string[] {
  return walk(root).filter(
    (file) =>
      (/\.tsx?$/.test(file) || /^apps\/web\/messages\/.*\.json$/.test(file)) &&
      !/\.(spec|generated)\.tsx?$/.test(file) &&
      !file.includes('__tests__') &&
      !file.includes('/generated/'),
  );
}

function main(): void {
  const found = ROOTS.flatMap(sourceFiles).flatMap((file) =>
    findScopeHrefs(file, readFileSync(file, 'utf8')),
  );
  for (const { file, line, text } of found) console.error(`${file}:${line}  ${text}`);
  if (found.length > 0) {
    console.error(
      `\ncheck:scope-hrefs: ${found.length} path(s) name their portal. Link without it: "/people/students", not "/institute/people/students".`,
    );
    process.exit(1);
  }
  console.log('check:scope-hrefs: no path names its portal.');
}

if (process.argv[1]?.endsWith('check-scope-hrefs.ts')) main();
