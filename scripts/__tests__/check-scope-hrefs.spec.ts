import { describe, expect, it } from 'vitest';
import { findScopeHrefs } from '../check-scope-hrefs';

const FILE = 'apps/web/src/app/page.tsx';

describe('findScopeHrefs', () => {
  it.each([
    "router.push('/institute/people/students');",
    'href={`/admin/users/${id}`}',
    '<Link href="/reseller/institutes">',
    "router.replace('/en/institute/login')",
    "const home = '/admin';",
    'href={`/${locale}/admin/monitoring`}',
    'const url = `${origin}/institute/leave`;',
    'const url = `${base}/${locale}/reseller/team`;',
    'const url = `${origin}/admin`;',
  ])('should report %s', (source) => {
    expect(findScopeHrefs(FILE, source)).toEqual([{ file: FILE, line: 1, text: source }]);
  });

  it.each([
    "router.push('/people/students');",
    "router.push('/institutes/new');",
    "router.push('/settings/institute');",
    "import { x } from '../admin/users';",
    '// Served from /institute/leave, see `/institute/leave`',
    ' * the `/admin/users` page',
  ])('should accept %s', (source) => {
    expect(findScopeHrefs(FILE, source)).toEqual([]);
  });

  it.each([
    '  "hint": "Open /institute/leave to apply.",',
    '  "link": "<a href=\\"/en/admin/users\\">Users</a>",',
    '  "path": "/reseller/team"',
  ])('should report %s in a message', (text) => {
    expect(findScopeHrefs('apps/web/messages/en/leave.json', text)).toHaveLength(1);
  });

  it.each([
    '  "roles": "Parent/institute admin",',
    '  "hint": "Open /institutes to see them.",',
    '  "either": "reseller/institute"',
  ])('should accept %s in a message', (text) => {
    expect(findScopeHrefs('apps/web/messages/en/leave.json', text)).toEqual([]);
  });

  it('should leave the middleware alone, which reads the prefix', () => {
    expect(findScopeHrefs('apps/web/src/middleware.ts', "const p = '/admin/x';")).toEqual([]);
  });

  it('should name the line', () => {
    expect(findScopeHrefs(FILE, "a\nb('/admin/x')")[0]?.line).toBe(2);
  });
});
