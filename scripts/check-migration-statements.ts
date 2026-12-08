/**
 * Gate — no migration statement breaks the migration transaction. `drizzle-kit migrate` applies
 * every pending migration in one transaction, so a failure undoes the whole run. PostgreSQL
 * refuses some statements inside a transaction block (the run fails on every deploy that
 * includes them), and a top-level COMMIT makes what came before it permanent even when a later
 * statement fails. `check:migrations` also fails on the first kind, but needs Docker and reports
 * PostgreSQL's raw error; this names the file and the statement in a second.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MIGRATIONS_DIR = join(process.cwd(), 'libs/database/migrations');

interface Rule {
  pattern: RegExp;
  reason: string;
}

const NO_TRANSACTION =
  'PostgreSQL refuses it inside a transaction block, and drizzle-kit migrate runs every pending' +
  ' migration in one; a migration of its own does not help';

const RULES: Rule[] = [
  { pattern: /^CREATE (UNIQUE )?INDEX CONCURRENTLY\b/, reason: NO_TRANSACTION },
  { pattern: /^DROP INDEX CONCURRENTLY\b/, reason: NO_TRANSACTION },
  { pattern: /^REINDEX\b.*\b(CONCURRENTLY|DATABASE|SYSTEM)\b/, reason: NO_TRANSACTION },
  { pattern: /^ALTER TABLE\b.*\bDETACH PARTITION\b.*\bCONCURRENTLY\b/, reason: NO_TRANSACTION },
  { pattern: /^VACUUM\b/, reason: NO_TRANSACTION },
  { pattern: /^(CREATE|DROP) (DATABASE|TABLESPACE)\b/, reason: NO_TRANSACTION },
  { pattern: /^ALTER DATABASE\b.*\bSET TABLESPACE\b/, reason: NO_TRANSACTION },
  { pattern: /^ALTER SYSTEM\b/, reason: NO_TRANSACTION },
  { pattern: /^CREATE SUBSCRIPTION\b/, reason: NO_TRANSACTION },
  {
    pattern: /^(BEGIN|START TRANSACTION|COMMIT|END|ROLLBACK|ABORT|PREPARE TRANSACTION)\b/,
    reason:
      'the migration runner owns the transaction; a COMMIT here makes the statements before it' +
      ' permanent even when a later one fails, which leaves the database half migrated',
  },
];

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9_]/.test(c);

/** Where a `/* … *\/` comment that opens at `i` ends; PostgreSQL nests them. */
function blockCommentEnd(sql: string, i: number): number {
  let depth = 0;
  let at = i;
  do {
    if (sql.startsWith('/*', at)) {
      depth++;
      at += 2;
    } else if (sql.startsWith('*/', at)) {
      depth--;
      at += 2;
    } else {
      at++;
    }
  } while (depth > 0 && at < sql.length);
  return at;
}

/** Where a string literal that opens at `i` ends; an `E'…'` string takes backslash escapes. */
function stringEnd(sql: string, i: number): number {
  const escapes = /[Ee]/.test(sql[i - 1] ?? '') && !isWordChar(sql[i - 2]);
  let at = i + 1;
  while (at < sql.length) {
    if ((escapes && sql[at] === '\\') || sql.startsWith("''", at)) at += 2;
    else if (sql[at] === "'") return at + 1;
    else at++;
  }
  return at;
}

/** Where a dollar-quoted body that opens at `i` ends, or -1 when `$` does not open one. */
function dollarQuoteEnd(sql: string, i: number): number {
  if (isWordChar(sql[i - 1])) return -1;
  const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
  if (!tag) return -1;
  const close = sql.indexOf(tag[0], i + tag[0].length);
  return close === -1 ? sql.length : close + tag[0].length;
}

function untilFound(found: number, length: number, after: number): number {
  return found === -1 ? length : found + after;
}

/**
 * The SQL with comments, string literals and dollar-quoted bodies replaced by spaces, so only
 * the statement structure is left to match. Quoted names are kept: one never starts a statement,
 * and they make the report readable.
 */
export function stripSql(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    let skipTo = -1;
    if (sql.startsWith('--', i)) skipTo = untilFound(sql.indexOf('\n', i), sql.length, 0);
    else if (sql.startsWith('/*', i)) skipTo = blockCommentEnd(sql, i);
    else if (sql[i] === "'") skipTo = stringEnd(sql, i);
    else if (sql[i] === '$') skipTo = dollarQuoteEnd(sql, i);

    if (skipTo !== -1) {
      out += ' ';
      i = skipTo;
    } else if (sql[i] === '"') {
      const stop = untilFound(sql.indexOf('"', i + 1), sql.length, 1);
      out += sql.slice(i, stop).replace(/;/g, ' ');
      i = stop;
    } else {
      out += sql[i];
      i++;
    }
  }
  return out;
}

/**
 * Top-level statements, upper case, whitespace collapsed. A semicolon inside a SQL-standard
 * function body (`BEGIN ATOMIC … END`) does not end the statement.
 */
export function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  const tokens = stripSql(sql)
    .toUpperCase()
    .split(/(;|\s+)/);
  let current: string[] = [];
  let atomicDepth = 0;
  for (const token of tokens) {
    if (token.trim() === '') continue;
    if (token === ';' && atomicDepth === 0) {
      if (current.length > 0) statements.push(current.join(' '));
      current = [];
      continue;
    }
    // Punctuation stays on the token, as in `(CONCURRENTLY)`.
    const word = token.startsWith('"') ? '' : token.replace(/[^A-Z_]/g, '');
    if (word === 'ATOMIC' && current.at(-1) === 'BEGIN') atomicDepth++;
    else if (atomicDepth > 0 && word === 'CASE') atomicDepth++;
    else if (atomicDepth > 0 && word === 'END') atomicDepth--;
    current.push(token);
  }
  if (current.length > 0) statements.push(current.join(' '));
  return statements;
}

export interface Violation {
  migration: string;
  statement: string;
  reason: string;
}

export function findViolations(dir: string): Violation[] {
  const folders = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'migration.sql')))
    .map((d) => d.name)
    .sort();
  const violations: Violation[] = [];
  for (const migration of folders) {
    const sql = readFileSync(join(dir, migration, 'migration.sql'), 'utf8');
    for (const statement of splitStatements(sql)) {
      const normalized = statement.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
      const rule = RULES.find((r) => r.pattern.test(normalized));
      if (rule) {
        violations.push({ migration, statement: normalized.slice(0, 80), reason: rule.reason });
      }
    }
  }
  return violations;
}

function main(): number {
  const violations = findViolations(MIGRATIONS_DIR);
  if (violations.length === 0) {
    console.log(
      'check:migration-statements — every migration statement runs inside the migration transaction.',
    );
    return 0;
  }
  for (const v of violations) {
    console.error(`✗ ${v.migration}: "${v.statement}" — ${v.reason}.`);
  }
  console.error(
    'Write the change without it: a plain CREATE INDEX (it locks writes to the table while it' +
      ' builds), no transaction control. docs/deployment.md → "Database migrations".',
  );
  return 1;
}

if (process.argv[1]?.endsWith('check-migration-statements.ts')) {
  process.exit(main());
}
