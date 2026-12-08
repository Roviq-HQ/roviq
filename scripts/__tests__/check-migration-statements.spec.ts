import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findViolations, MIGRATIONS_DIR, splitStatements } from '../check-migration-statements';

let dir: string;

function migration(name: string, sql: string): void {
  mkdirSync(join(dir, name));
  writeFileSync(join(dir, name, 'migration.sql'), sql);
}

function refused(sql: string): string[] {
  migration('001_test', sql);
  return findViolations(dir).map((v) => v.statement);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'migration-statements-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('findViolations', () => {
  it.each([
    ['CREATE INDEX CONCURRENTLY "i" ON "t" ("a");', 'CREATE INDEX CONCURRENTLY'],
    ['create unique index concurrently i on t (a);', 'CREATE UNIQUE INDEX CONCURRENTLY'],
    ['DROP INDEX CONCURRENTLY IF EXISTS "i";', 'DROP INDEX CONCURRENTLY'],
    ['REINDEX (CONCURRENTLY) TABLE "t";', 'REINDEX CONCURRENTLY'],
    ['REINDEX TABLE CONCURRENTLY "t";', 'REINDEX TABLE CONCURRENTLY'],
    ['ALTER TABLE "p" DETACH PARTITION "c" CONCURRENTLY;', 'ALTER TABLE'],
    ['VACUUM ANALYZE "t";', 'VACUUM'],
    ['CREATE DATABASE x;', 'CREATE DATABASE'],
    ["ALTER SYSTEM SET work_mem = '64MB';", 'ALTER SYSTEM'],
    ['ALTER TABLE t ADD COLUMN a int;\nCOMMIT;\nALTER TABLE t ADD COLUMN b int;', 'COMMIT'],
    ['BEGIN;\nALTER TABLE t ADD COLUMN a int;', 'BEGIN'],
    ['START TRANSACTION;', 'START TRANSACTION'],
  ])('should refuse %s', (sql, start) => {
    const statements = refused(sql);
    expect(statements).toHaveLength(1);
    expect(statements[0]?.startsWith(start)).toBe(true);
  });

  it('should name the migration that holds the statement', () => {
    migration('001_ok', 'ALTER TABLE t ADD COLUMN a int;');
    migration('002_bad', 'ALTER TABLE t ADD COLUMN b int;\n--> statement-breakpoint\nCOMMIT;');

    expect(findViolations(dir).map((v) => v.migration)).toEqual(['002_bad']);
  });

  it('should accept BEGIN and END inside a DO block and a function body', () => {
    const sql = [
      'DO $$ BEGIN CREATE ROLE r; EXCEPTION WHEN duplicate_object THEN NULL; END $$;',
      'CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $fn$',
      'BEGIN',
      '  COMMIT;',
      '  RETURN NEW;',
      'END;',
      '$fn$;',
    ].join('\n');

    expect(refused(sql)).toEqual([]);
  });

  it('should accept a SQL-standard function body ending in END', () => {
    const sql =
      'CREATE FUNCTION f(x int) RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT CASE WHEN x > 0' +
      ' THEN 1 ELSE 0 END; SELECT 2; END;';

    expect(refused(sql)).toEqual([]);
  });

  it('should accept the forbidden words inside comments, strings and quoted names', () => {
    const sql = [
      '-- COMMIT;',
      '/* VACUUM; /* nested */ CREATE INDEX CONCURRENTLY i ON t (a); */',
      "COMMENT ON TABLE t IS 'it is fine; COMMIT; VACUUM';",
      "SELECT E'it\\'s; COMMIT';",
      'ALTER TABLE "commit" ADD COLUMN "vacuum" int;',
    ].join('\n');

    expect(refused(sql)).toEqual([]);
  });

  it('should accept REFRESH MATERIALIZED VIEW CONCURRENTLY, which runs inside a transaction', () => {
    expect(refused('REFRESH MATERIALIZED VIEW CONCURRENTLY "v";')).toEqual([]);
  });

  it('should accept a plain index and other DDL', () => {
    const sql = [
      'CREATE UNIQUE INDEX "uq" ON "t" ("a") WHERE "deleted_at" IS NULL;',
      'ALTER TYPE "s" ADD VALUE \'X\';',
      'ALTER TABLE "t" ALTER COLUMN "a" SET NOT NULL;',
    ].join('\n--> statement-breakpoint\n');

    expect(refused(sql)).toEqual([]);
  });

  it('should pass on the repository migrations', () => {
    expect(findViolations(MIGRATIONS_DIR)).toEqual([]);
  });
});

describe('splitStatements', () => {
  it('should split on semicolons outside bodies', () => {
    expect(splitStatements("SELECT 1; DO $$ BEGIN NULL; END $$; SELECT ';'")).toEqual([
      'SELECT 1',
      'DO',
      'SELECT',
    ]);
  });
});
