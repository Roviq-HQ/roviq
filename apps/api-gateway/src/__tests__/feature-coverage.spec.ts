// A key in the catalogue that no operation requires sells nothing; a seed plan with a key the
// catalogue lacks grants nothing. Both are read from source, like `ability-coverage.spec.ts`.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { FEATURE_KEYS, isFeatureKey } from '@roviq/common-types';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(import.meta.dirname, '../../../..');
const SOURCES = [join(import.meta.dirname, '..'), join(REPO_ROOT, 'ee/apps/api-gateway/src')];
const SEED_PLANS = join(REPO_ROOT, 'ee/libs/database/src/seed/billing.ts');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== 'node_modules' && entry !== '__tests__') out.push(...sourceFiles(full));
    } else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts')) {
      out.push(full);
    }
  }
  return out;
}

const REQUIRES_FEATURE_RE = /@RequiresFeature\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Keys named by `@RequiresFeature(...)` in the given sources. */
function requiredKeys(sources: readonly string[]): Set<string> {
  const keys = new Set<string>();
  for (const source of sources) {
    for (const match of source.matchAll(REQUIRES_FEATURE_RE)) keys.add(match[1]);
  }
  return keys;
}

const FEATURES_RE = /features:\s*\[([^\]]*)\]/g;
const QUOTED_RE = /['"]([^'"]+)['"]/g;

/** Every quoted key inside a `features: [...]` list, and how many lists there were. */
function seedPlanKeys(source: string): { lists: number; keys: string[] } {
  const lists = [...source.matchAll(FEATURES_RE)];
  return {
    lists: lists.length,
    keys: lists.flatMap((list) => [...list[1].matchAll(QUOTED_RE)].map((key) => key[1])),
  };
}

function keysWithoutOperation(catalogue: readonly string[], required: Set<string>): string[] {
  return catalogue.filter((key) => !required.has(key));
}

describe('Feature coverage', () => {
  it('should report a catalogue key that no operation requires', () => {
    const required = requiredKeys([
      "@RequiresFeature('examination.report_cards')\n  reportCards() {}",
    ]);

    expect(keysWithoutOperation(['examination.report_cards', 'fees.reminders'], required)).toEqual([
      'fees.reminders',
    ]);
  });

  it('should require every catalogue key on at least one operation', () => {
    const files = SOURCES.flatMap(sourceFiles);
    const required = requiredKeys(files.map((file) => readFileSync(file, 'utf8')));

    expect(required.size).toBeGreaterThan(0);
    expect(keysWithoutOperation(FEATURE_KEYS, required)).toEqual([]);
  });

  it('should require only catalogue keys', () => {
    const offenders: string[] = [];
    for (const file of SOURCES.flatMap(sourceFiles)) {
      for (const key of requiredKeys([readFileSync(file, 'utf8')])) {
        if (!isFeatureKey(key)) offenders.push(`${relative(REPO_ROOT, file)} → ${key}`);
      }
    }

    expect(offenders).toEqual([]);
  });

  it('should give seed plans only catalogue keys', () => {
    const { lists, keys } = seedPlanKeys(readFileSync(SEED_PLANS, 'utf8'));

    expect(lists).toBeGreaterThanOrEqual(3); // a list the regex stops finding must fail, not pass
    expect(keys.filter((key) => !isFeatureKey(key))).toEqual([]);
  });
});
