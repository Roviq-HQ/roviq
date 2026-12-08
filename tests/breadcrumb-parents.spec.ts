import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const fromRoot = (path: string): string => fileURLToPath(new URL(`../${path}`, import.meta.url));

const breadcrumbs = readFileSync(
  fromRoot('libs/frontend/ui/src/components/layout/breadcrumbs.tsx'),
  'utf8',
);
const listed = /CATEGORY_ONLY_SEGMENTS = new Set\(\[([^\]]*)\]\)/.exec(breadcrumbs)?.[1] ?? '';
const categoryOnly = new Set(listed.split(',').map((name) => name.trim().replace(/'/g, '')));

/** The URL paths (without locale and portal) of the pages under a portal's `(dashboard)` folder. */
function dashboardPages(portal: string): Set<string> {
  const pages = new Set<string>();
  const walk = (dir: string, segments: string[]): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const isGroup = entry.name.startsWith('(') && entry.name.endsWith(')');
        walk(`${dir}/${entry.name}`, isGroup ? segments : [...segments, entry.name]);
      } else if (entry.name === 'page.tsx') {
        pages.add(segments.join('/'));
      }
    }
  };
  walk(fromRoot(`apps/web/src/app/[locale]/${portal}/(dashboard)`), []);
  return pages;
}

// The breadcrumb links every segment before the last. A segment with no page of its own makes
// that link, and the prefetch Next sends for it, answer 404.
describe('breadcrumb parents', () => {
  it.each(['admin', 'reseller', 'institute'])('each has a page in the %s portal', (portal) => {
    const pages = dashboardPages(portal);
    const missing = new Set<string>();
    for (const page of pages) {
      const segments = page.split('/');
      for (let length = 1; length < segments.length; length++) {
        const parent = segments.slice(0, length).join('/');
        if (!pages.has(parent) && !categoryOnly.has(segments[length - 1] ?? '')) {
          missing.add(parent);
        }
      }
    }

    expect(categoryOnly.size).toBeGreaterThan(0);
    expect(pages.size).toBeGreaterThan(10);
    expect([...missing].sort()).toEqual([]);
  });
});
