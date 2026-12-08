import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type AuditReport,
  findAuditProblems,
  imageProducts,
  installedPurls,
  npmPurl,
  OVERRIDE_REASONS,
  parseAuditOutput,
  parseVexDocument,
  VEX_PATH,
  type VexStatement,
} from '../check-audit';

const TODAY = '2026-11-28';
const ID = 'GHSA-aaaa-bbbb-cccc';
const LEFT_PAD = 'pkg:npm/left-pad@1.0.0';
const PRODUCTS = new Set(['pkg:oci/api-gateway', 'pkg:oci/migrator']);

function advisory(id: string, module: string, severity: string): AuditReport['advisories'][string] {
  return {
    github_advisory_id: id,
    module_name: module,
    severity,
    title: `${module} problem`,
    url: `https://github.com/advisories/${id}`,
    findings: [{ version: '1.0.0', paths: [`.>parent>${module}`] }],
  };
}

function report(...advisories: AuditReport['advisories'][string][]): AuditReport {
  return { advisories: Object.fromEntries(advisories.map((a, i) => [String(i), a])) };
}

const statement = (overrides: Partial<VexStatement> = {}): VexStatement => ({
  vulnerability: { name: 'CVE-2026-0001', aliases: [ID] },
  products: [{ '@id': 'pkg:oci/api-gateway', subcomponents: [{ '@id': LEFT_PAD }] }],
  status: 'not_affected',
  justification: 'vulnerable_code_not_in_execute_path',
  impact_statement: 'Only the parser is affected, and nothing in the image calls the parser.',
  timestamp: '2026-11-01T00:00:00Z',
  ...overrides,
});

const check = (
  r: AuditReport,
  statements: VexStatement[] = [],
  overrides: Record<string, string> = {},
  overrideReasons: Record<string, string> = {},
  installed: string[] = [LEFT_PAD],
) =>
  findAuditProblems(r, {
    overrides,
    today: TODAY,
    vex: { statements },
    installed: new Set(installed),
    products: PRODUCTS,
    overrideReasons,
  });

const root = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('check-audit', () => {
  it('should give every override in package.json a reason, and no reason without one', () => {
    const pkg = JSON.parse(root('package.json')) as {
      pnpm: { overrides: Record<string, string> };
    };
    expect(Object.keys(OVERRIDE_REASONS).sort()).toEqual(Object.keys(pkg.pnpm.overrides).sort());
  });

  it('should find no problem in the committed statements themselves', () => {
    const problems = findAuditProblems(report(), {
      overrides: {},
      today: new Date().toISOString().slice(0, 10),
      vex: parseVexDocument(root(VEX_PATH)),
      installed: installedPurls(root('pnpm-lock.yaml')),
      products: imageProducts(root('.github/workflows/publish-images.yaml')),
      overrideReasons: {},
    });
    expect(problems).toEqual([]);
  });

  it('should pass a report without advisories', () => {
    expect(check(report())).toEqual([]);
  });

  it.each(['high', 'critical'])('should fail on an unlisted %s advisory', (severity) => {
    expect(check(report(advisory(ID, 'left-pad', severity)))).toEqual([
      {
        rule: 'unlisted-advisory',
        subject: ID,
        detail: `${severity} in left-pad 1.0.0 via .>parent>left-pad: left-pad problem (https://github.com/advisories/${ID})`,
      },
    ]);
  });

  it.each(['moderate', 'low', 'info'])('should pass an unlisted %s advisory', (severity) => {
    expect(check(report(advisory(ID, 'left-pad', severity)))).toEqual([]);
  });

  it('should pass an advisory a statement covers by alias for the installed version', () => {
    expect(check(report(advisory(ID, 'left-pad', 'high')), [statement()])).toEqual([]);
  });

  it('should pass an advisory a statement covers by name', () => {
    const named = statement({ vulnerability: { name: ID } });
    expect(check(report(advisory(ID, 'left-pad', 'high')), [named])).toEqual([]);
  });

  it('should fail an advisory whose statement is about another version', () => {
    const other = 'pkg:npm/left-pad@0.9.0';
    const old = statement({
      products: [{ '@id': 'pkg:oci/api-gateway', subcomponents: [{ '@id': other }] }],
    });
    const rules = check(report(advisory(ID, 'left-pad', 'high')), [old], {}, {}, [
      LEFT_PAD,
      other,
    ]).map((p) => p.rule);
    expect(rules).toEqual(['unlisted-advisory']);
  });

  it('should fail an advisory whose statement is about another package', () => {
    const other = 'pkg:npm/right-pad@1.0.0';
    const wrong = statement({
      products: [{ '@id': 'pkg:oci/api-gateway', subcomponents: [{ '@id': other }] }],
    });
    const rules = check(report(advisory(ID, 'left-pad', 'high')), [wrong], {}, {}, [
      LEFT_PAD,
      other,
    ]).map((p) => p.rule);
    expect(rules).toEqual(['unlisted-advisory']);
  });

  it('should fail a statement about a version the lockfile no longer holds', () => {
    expect(check(report(), [statement()], {}, {}, [])).toEqual([
      {
        rule: 'stale-statement',
        subject: 'CVE-2026-0001',
        detail: `${LEFT_PAD} is no longer in pnpm-lock.yaml: remove it from the statement`,
      },
    ]);
  });

  it('should pass a statement on the last day before its review', () => {
    const fresh = statement({ timestamp: '2026-08-30T00:00:00Z' });
    expect(check(report(), [fresh])).toEqual([]);
  });

  it('should fail a statement due for review, and not let it cover the advisory', () => {
    const old = statement({ timestamp: '2026-08-29T00:00:00Z' });
    expect(check(report(advisory(ID, 'left-pad', 'high')), [old]).map((p) => p.rule)).toEqual([
      'expired-statement',
      'unlisted-advisory',
    ]);
  });

  it('should count the review from last_updated', () => {
    const reviewed = statement({
      timestamp: '2026-01-01T00:00:00Z',
      last_updated: '2026-11-01T00:00:00Z',
    });
    expect(check(report(), [reviewed])).toEqual([]);
  });

  it.each([
    [{ status: 'affected' }, 'status "affected" (only not_affected and fixed are recorded)'],
    [
      { status: 'under_investigation' },
      'status "under_investigation" (only not_affected and fixed are recorded)',
    ],
    [{ justification: undefined }, 'not_affected needs a justification from the OpenVEX list'],
    [{ justification: 'trust_me' }, 'not_affected needs a justification from the OpenVEX list'],
    [{ impact_statement: 'not used' }, 'not_affected needs an impact_statement a reader can check'],
    [{ products: [] }, 'no product'],
    [
      { products: [{ '@id': 'pkg:oci/other', subcomponents: [{ '@id': LEFT_PAD }] }] },
      'product pkg:oci/other is not an image the publish workflow builds',
    ],
    [
      { products: [{ '@id': 'pkg:oci/api-gateway' }] },
      'product pkg:oci/api-gateway names no subcomponent (the affected package)',
    ],
    [{ timestamp: 'yesterday' }, 'timestamp or last_updated is not a date'],
  ] satisfies [Partial<VexStatement>, string][])(
    'should refuse a statement with %j',
    (overrides, detail) => {
      expect(check(report(), [statement(overrides)])).toEqual([
        { rule: 'invalid-statement', subject: 'CVE-2026-0001', detail },
      ]);
    },
  );

  it('should refuse an npm scope written with @ in a package URL', () => {
    const purl = 'pkg:npm/@scope/pad@1.0.0';
    const scoped = statement({
      products: [{ '@id': 'pkg:oci/api-gateway', subcomponents: [{ '@id': purl }] }],
    });
    expect(check(report(), [scoped], {}, {}, [purl])).toEqual([
      {
        rule: 'invalid-statement',
        subject: 'CVE-2026-0001',
        detail: `${purl} is not a package URL with a version (an npm scope is written %40)`,
      },
    ]);
  });

  it('should accept a fixed statement without a justification', () => {
    const fixed = statement({
      status: 'fixed',
      justification: undefined,
      impact_statement: undefined,
    });
    expect(check(report(advisory(ID, 'left-pad', 'high')), [fixed])).toEqual([]);
  });

  it('should fail an override without a reason', () => {
    expect(check(report(), [], { 'parent>left-pad': '^1.0.1' })).toEqual([
      {
        rule: 'override-without-reason',
        subject: 'parent>left-pad',
        detail: 'pnpm.overrides entry without a reason in OVERRIDE_REASONS',
      },
    ]);
  });

  it('should fail a reason whose override is gone', () => {
    expect(check(report(), [], {}, { 'parent>left-pad': 'GHSA-aaaa-bbbb-cccc' })).toEqual([
      {
        rule: 'reason-without-override',
        subject: 'parent>left-pad',
        detail: 'OVERRIDE_REASONS names an override that package.json no longer has',
      },
    ]);
  });

  it('should pass an override with its reason', () => {
    const overrides = { 'parent>left-pad': '^1.0.1' };
    expect(check(report(), [], overrides, { 'parent>left-pad': 'GHSA-aaaa-bbbb-cccc' })).toEqual(
      [],
    );
  });

  describe('reading the lockfile, the workflow and the VEX document', () => {
    it('should write an npm scope as %40 in a package URL', () => {
      expect(npmPurl('@graphql-tools/utils', '12.0.1')).toBe(
        'pkg:npm/%40graphql-tools/utils@12.0.1',
      );
      expect(npmPurl('left-pad', '1.0.0')).toBe(LEFT_PAD);
    });

    it('should list the packages section of a lockfile and nothing else', () => {
      const lockfile = [
        'importers:',
        '  .:',
        '    dependencies:',
        '      left-pad:',
        'packages:',
        '',
        "  '@scope/pad@2.1.0':",
        '    resolution: {integrity: sha512-x}',
        '  left-pad@1.0.0:',
        'snapshots:',
        '  right-pad@3.0.0: {}',
      ].join('\n');
      expect([...installedPurls(lockfile)]).toEqual(['pkg:npm/%40scope/pad@2.1.0', LEFT_PAD]);
    });

    it('should name one product for each image of the publish workflow', () => {
      const workflow = [
        'jobs:',
        '  build:',
        '    strategy:',
        '      matrix:',
        '        include:',
        '          - name: api-gateway',
        '            dockerfile: docker/Dockerfile.backend',
        '          - name: web',
        '            dockerfile: docker/Dockerfile.web',
        '    steps:',
        '      - name: Checkout',
      ].join('\n');
      expect([...imageProducts(workflow)]).toEqual(['pkg:oci/api-gateway', 'pkg:oci/web']);
    });

    const document = (extra: Record<string, unknown>) =>
      JSON.stringify({
        '@context': 'https://openvex.dev/ns/v0.2.0',
        '@id': 'https://example.test/vex',
        author: 'Roviq',
        timestamp: '2026-11-01T00:00:00Z',
        version: 1,
        statements: [statement()],
        ...extra,
      });

    it('should read a document', () => {
      expect(parseVexDocument(document({}))).toEqual({ statements: [statement()] });
    });

    it.each([
      [{ '@context': 'https://openvex.dev/ns/v0.0.1' }, 'must have "@context"'],
      [{ author: '' }, 'must have a "author" string'],
      [{ version: 0 }, 'must have a whole-number "version" of 1 or more'],
      [{ statements: {} }, 'must have a "statements" list'],
      [{ statements: [{ status: 'not_affected' }] }, 'statement 1 needs a vulnerability name'],
    ])('should refuse a document with %j', (extra, message) => {
      expect(() => parseVexDocument(document(extra))).toThrow(message);
    });

    it('should refuse a document that is not JSON', () => {
      expect(() => parseVexDocument('{')).toThrow(`${VEX_PATH} is not JSON`);
    });
  });

  describe('reading the pnpm audit output', () => {
    it('should read a report', () => {
      const r = report(advisory('GHSA-aaaa-bbbb-cccc', 'left-pad', 'high'));
      expect(parseAuditOutput(JSON.stringify({ ...r, metadata: {} }), '')).toEqual({
        ...r,
        metadata: {},
      });
    });

    it('should refuse the error pnpm prints when the registry is unreachable', () => {
      const stdout = JSON.stringify({
        error: { code: 'ECONNREFUSED', message: 'request to http://127.0.0.1:9/ failed' },
      });
      expect(() => parseAuditOutput(stdout, '')).toThrow(
        'pnpm audit could not read the advisory list from the registry (ECONNREFUSED: request to http://127.0.0.1:9/ failed).',
      );
    });

    it('should refuse output that is not JSON', () => {
      expect(() => parseAuditOutput('', 'ERR_PNPM_FETCH_500')).toThrow(
        'pnpm audit printed no JSON report. Output:\nERR_PNPM_FETCH_500',
      );
    });

    it('should refuse JSON without advisories', () => {
      expect(() => parseAuditOutput('{"metadata":{}}', '')).toThrow(
        'pnpm audit printed JSON without an "advisories" object.',
      );
    });
  });
});
