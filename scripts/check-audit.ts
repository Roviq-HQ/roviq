// CI guard — no high or critical advisory in the production dependency tree goes unseen.
// It runs `pnpm audit --prod` (the packages under `dependencies` and what they pull in) and
// fails on a high or critical advisory that vex/openvex.json does not cover for the installed
// version, on a statement that is malformed, due for review or about a version the lockfile no
// longer holds, and on a `pnpm.overrides` entry in package.json without its reason in
// OVERRIDE_REASONS (package.json holds no comments).
// It needs the npm registry: when the advisory list cannot be read the check fails.
// What to do with a new advisory: docs/dependency-updates.md → "Security advisories".

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const VEX_PATH = 'vex/openvex.json';
const IMAGES_WORKFLOW_PATH = '.github/workflows/publish-images.yaml';
const OPENVEX_CONTEXT = 'https://openvex.dev/ns/v0.2.0';

/** A statement is read again this many days after its `last_updated` (or `timestamp`). */
export const REVIEW_AFTER_DAYS = 90;

/** Published statuses: an affected or undecided advisory is fixed, not recorded. */
const STATUSES = new Set(['not_affected', 'fixed']);

/** The OpenVEX justifications for `not_affected`. */
const JUSTIFICATIONS = new Set([
  'component_not_present',
  'vulnerable_code_not_present',
  'vulnerable_code_not_in_execute_path',
  'vulnerable_code_cannot_be_controlled_by_adversary',
  'inline_mitigations_already_exist',
]);

const MIN_IMPACT_STATEMENT = 40;

/** The parts of an OpenVEX statement this check reads. */
export interface VexStatement {
  vulnerability: { name: string; aliases?: string[] };
  products: { '@id': string; subcomponents?: { '@id': string }[] }[];
  status: string;
  justification?: string;
  impact_statement?: string;
  timestamp: string;
  last_updated?: string;
}

export interface VexDocument {
  statements: VexStatement[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStatement(value: unknown): value is VexStatement {
  if (!isRecord(value)) return false;
  const { vulnerability, products, status, timestamp } = value;
  return (
    isRecord(vulnerability) &&
    typeof vulnerability.name === 'string' &&
    (vulnerability.aliases === undefined ||
      (Array.isArray(vulnerability.aliases) &&
        vulnerability.aliases.every((alias) => typeof alias === 'string'))) &&
    Array.isArray(products) &&
    products.every(
      (product) =>
        isRecord(product) &&
        typeof product['@id'] === 'string' &&
        (product.subcomponents === undefined ||
          (Array.isArray(product.subcomponents) &&
            product.subcomponents.every(
              (part) => isRecord(part) && typeof part['@id'] === 'string',
            ))),
    ) &&
    typeof status === 'string' &&
    typeof timestamp === 'string' &&
    ['justification', 'impact_statement', 'last_updated'].every(
      (key) => value[key] === undefined || typeof value[key] === 'string',
    )
  );
}

/** The OpenVEX document; throws with a readable message when it is not one. */
export function parseVexDocument(text: string): VexDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`${VEX_PATH} is not JSON (${err instanceof Error ? err.message : err}).`);
  }
  if (!isRecord(parsed) || parsed['@context'] !== OPENVEX_CONTEXT) {
    throw new Error(`${VEX_PATH} must have "@context": "${OPENVEX_CONTEXT}".`);
  }
  for (const key of ['@id', 'author', 'timestamp']) {
    if (typeof parsed[key] !== 'string' || parsed[key] === '') {
      throw new Error(`${VEX_PATH} must have a "${key}" string.`);
    }
  }
  if (!Number.isInteger(parsed.version) || Number(parsed.version) < 1) {
    throw new Error(`${VEX_PATH} must have a whole-number "version" of 1 or more.`);
  }
  const { statements } = parsed;
  if (!Array.isArray(statements)) {
    throw new Error(`${VEX_PATH} must have a "statements" list.`);
  }
  statements.forEach((statement, index) => {
    if (!isStatement(statement)) {
      throw new Error(
        `${VEX_PATH}: statement ${index + 1} needs a vulnerability name, products with "@id", ` +
          'a status and a timestamp, each of the right type.',
      );
    }
  });
  return { statements: statements.filter(isStatement) };
}

/** The package URL scanners report for an npm package: the scope's `@` is written `%40`. */
export function npmPurl(name: string, version: string): string {
  return `pkg:npm/${name.startsWith('@') ? `%40${name.slice(1)}` : name}@${version}`;
}

/** Every `name@version` in the `packages:` section of pnpm-lock.yaml, as package URLs. */
export function installedPurls(lockfile: string): Set<string> {
  const purls = new Set<string>();
  let inPackages = false;
  for (const line of lockfile.split('\n')) {
    if (/^\S/.test(line)) inPackages = line.startsWith('packages:');
    if (!inPackages) continue;
    const key = /^ {2}'?([^\s'][^']*?)'?:$/.exec(line)?.[1];
    if (key === undefined) continue;
    const at = key.indexOf('@', 1);
    if (at > 0) purls.add(npmPurl(key.slice(0, at), key.slice(at + 1)));
  }
  return purls;
}

/** `pkg:oci/<name>` for each image the publish workflow builds: a matrix entry with a dockerfile. */
export function imageProducts(workflow: string): Set<string> {
  const products = new Set<string>();
  for (const match of workflow.matchAll(/^\s+- name: ([\w-]+)\s*\n\s+dockerfile:/gm)) {
    products.add(`pkg:oci/${match[1]}`);
  }
  return products;
}

const UNUSED_DRIZZLE_PEER =
  'An optional peer of drizzle-orm that no code uses; the lockfile kept it resolved after ' +
  'Prisma left the tree';

/** The reason for each `pnpm.overrides` entry in package.json, naming the advisory it answers. */
export const OVERRIDE_REASONS: Readonly<Record<string, string>> = {
  '@nestjs/terminus>@prisma/client':
    'An optional peer of terminus that nothing here uses; it pulled Prisma, hono, mysql2, ' +
    'effect and deepmerge-ts into the tree (GHSA-q5qw-h33p-qvwr, GHSA-88fw-hqm2-52qc, ' +
    'GHSA-3f6p-5ww8-9rcr, GHSA-38f7-945m-qr2g, GHSA-ggr8-5vv4-36mx and more).',
  'drizzle-orm>mssql':
    'drizzle-orm 1.0 beta declares the SQL Server driver a required peer; the app uses pg ' +
    'only. It pulled tedious and @azure/msal-node (GHSA-xcx6-jx8p-x3h5).',
  'drizzle-orm>@types/mssql': 'As drizzle-orm>mssql: a required peer that pulled tedious.',
  'drizzle-orm>@electric-sql/pglite': UNUSED_DRIZZLE_PEER,
  'drizzle-orm>better-sqlite3': UNUSED_DRIZZLE_PEER,
  'drizzle-orm>mysql2': `${UNUSED_DRIZZLE_PEER} (GHSA-3f6p-5ww8-9rcr)`,
  'drizzle-orm>postgres': UNUSED_DRIZZLE_PEER,
  'drizzle-orm>valibot': `${UNUSED_DRIZZLE_PEER} (GHSA-5qjj-4xww-7phc)`,
  'gaxios>rimraf':
    'gaxios 7.1.3 lists rimraf under dependencies but no file of it loads rimraf; gaxios 8 ' +
    'dropped it, and gcp-metadata 8 (through the OpenTelemetry GCP resource detector) pins ' +
    '7.1.3. It pulled glob 10 and minimatch 9 (GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g, ' +
    'GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4).',
  'firebase>@firebase/firestore':
    'The firebase package depends on every Firebase product; the web app loads firebase/app ' +
    'and firebase/messaging only. Firestore pins @grpc/grpc-js ~1.9.0 in its latest release ' +
    '(GHSA-m9gg-hp2v-232j, GHSA-f596-whhp-79r4).',
  'firebase>@firebase/firestore-compat':
    'As firebase>@firebase/firestore: the compat wrapper depends on Firestore.',
  'minimatch@11.0.8':
    'nx, @nx/devkit and @nx/playwright 24.1.1 (latest) pin minimatch 11.0.8 exactly ' +
    '(GHSA-3924-r96c-gp9w, fixed in 11.0.10). Remove it when an Nx release moves the pin.',
  'graphql-config>minimatch':
    'graphql-config asks for minimatch ^10 in every release, and 10.x has no fix ' +
    '(GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4). Its one call, minimatch(path, pattern, ' +
    '{ dot: true }), is the same in 11; `pnpm codegen` output is unchanged.',
};

const GATED = new Set(['high', 'critical']);

/** The parts of `pnpm audit --json` this check reads. */
export interface AuditReport {
  advisories: Record<
    string,
    {
      github_advisory_id: string;
      module_name: string;
      severity: string;
      title: string;
      url: string;
      findings: { version: string; paths: string[] }[];
    }
  >;
}

export type AuditRule =
  | 'unlisted-advisory'
  | 'invalid-statement'
  | 'expired-statement'
  | 'stale-statement'
  | 'override-without-reason'
  | 'reason-without-override';

export interface AuditProblem {
  rule: AuditRule;
  /** The advisory id or the override selector. */
  subject: string;
  detail: string;
}

/** The advisory report from `pnpm audit` output; throws with a readable message otherwise. */
export function parseAuditOutput(stdout: string, stderr: string): AuditReport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(
      `pnpm audit printed no JSON report. Output:\n${(stdout + stderr).trim() || '(none)'}`,
    );
  }
  if (typeof parsed === 'object' && parsed !== null && 'error' in parsed) {
    const { error } = parsed as { error: { code?: string; message?: string } };
    throw new Error(
      `pnpm audit could not read the advisory list from the registry ` +
        `(${error.code ?? 'no code'}: ${error.message ?? 'no message'}).`,
    );
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('advisories' in parsed) ||
    typeof parsed.advisories !== 'object' ||
    parsed.advisories === null
  ) {
    throw new Error('pnpm audit printed JSON without an "advisories" object.');
  }
  return parsed as AuditReport;
}

/** What the check compares the advisory report with. */
export interface AuditInputs {
  overrides: Readonly<Record<string, string>>;
  /** `YYYY-MM-DD`. */
  today: string;
  vex: VexDocument;
  /** Package URLs of what the lockfile holds: `installedPurls()`. */
  installed: ReadonlySet<string>;
  /** The product ids a statement may name: `imageProducts()`. */
  products: ReadonlySet<string>;
  overrideReasons?: Readonly<Record<string, string>>;
}

function statementIds(statement: VexStatement): string[] {
  return [statement.vulnerability.name, ...(statement.vulnerability.aliases ?? [])];
}

function statementPurls(statement: VexStatement): string[] {
  return statement.products.flatMap((p) => (p.subcomponents ?? []).map((part) => part['@id']));
}

/** The day a statement is due for review, `YYYY-MM-DD`; undefined when its dates do not parse. */
function reviewDay(statement: VexStatement): string | undefined {
  const times = [statement.timestamp, statement.last_updated ?? statement.timestamp].map((t) =>
    Date.parse(t),
  );
  if (times.some(Number.isNaN)) return undefined;
  return new Date(Math.max(...times) + REVIEW_AFTER_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/** What is wrong with the statement's own fields, one line each. */
function invalidFields(statement: VexStatement, products: ReadonlySet<string>): string[] {
  const invalid: string[] = [];
  if (statement.vulnerability.name === '') invalid.push('the vulnerability has no name');
  if (!STATUSES.has(statement.status)) {
    invalid.push(`status "${statement.status}" (only not_affected and fixed are recorded)`);
  }
  if (statement.status === 'not_affected') {
    if (!JUSTIFICATIONS.has(statement.justification ?? '')) {
      invalid.push('not_affected needs a justification from the OpenVEX list');
    }
    if ((statement.impact_statement ?? '').trim().length < MIN_IMPACT_STATEMENT) {
      invalid.push('not_affected needs an impact_statement a reader can check');
    }
  }
  if (statement.products.length === 0) invalid.push('no product');
  for (const product of statement.products) {
    if (!products.has(product['@id'])) {
      invalid.push(`product ${product['@id']} is not an image the publish workflow builds`);
    }
    if ((product.subcomponents ?? []).length === 0) {
      invalid.push(`product ${product['@id']} names no subcomponent (the affected package)`);
    }
  }
  for (const purl of statementPurls(statement)) {
    if (!/^pkg:[a-z]+\/[^@]+@.+$/.test(purl) || purl.startsWith('pkg:npm/@')) {
      invalid.push(`${purl} is not a package URL with a version (an npm scope is written %40)`);
    }
  }
  return invalid;
}

function statementProblems(
  statement: VexStatement,
  { today, installed, products }: AuditInputs,
): AuditProblem[] {
  const subject = statement.vulnerability.name || '(no name)';
  const invalid = invalidFields(statement, products);
  const due = reviewDay(statement);
  if (due === undefined) invalid.push('timestamp or last_updated is not a date');

  const problems: AuditProblem[] = invalid.map((detail) => ({
    rule: 'invalid-statement',
    subject,
    detail,
  }));
  if (due !== undefined && due < today) {
    problems.push({
      rule: 'expired-statement',
      subject,
      detail: `due for review since ${due}: check the reason again, then set last_updated`,
    });
  }
  for (const purl of new Set(statementPurls(statement))) {
    if (purl.startsWith('pkg:npm/') && !installed.has(purl)) {
      problems.push({
        rule: 'stale-statement',
        subject,
        detail: `${purl} is no longer in pnpm-lock.yaml: remove it from the statement`,
      });
    }
  }
  return problems;
}

export function findAuditProblems(report: AuditReport, inputs: AuditInputs): AuditProblem[] {
  const { overrides, vex, overrideReasons = OVERRIDE_REASONS } = inputs;
  const problems: AuditProblem[] = [];

  const covered = new Set<string>();
  for (const statement of vex.statements) {
    const found = statementProblems(statement, inputs);
    problems.push(...found);
    if (found.some((problem) => problem.rule !== 'stale-statement')) continue;
    for (const id of statementIds(statement)) {
      for (const purl of statementPurls(statement)) covered.add(`${id} ${purl}`);
    }
  }

  for (const advisory of Object.values(report.advisories)) {
    if (!GATED.has(advisory.severity)) continue;
    const id = advisory.github_advisory_id;
    for (const finding of advisory.findings) {
      if (covered.has(`${id} ${npmPurl(advisory.module_name, finding.version)}`)) continue;
      problems.push({
        rule: 'unlisted-advisory',
        subject: id,
        detail: `${advisory.severity} in ${advisory.module_name} ${finding.version} via ${finding.paths[0] ?? '?'}: ${advisory.title} (${advisory.url})`,
      });
    }
  }

  for (const selector of Object.keys(overrides)) {
    if (overrideReasons[selector] === undefined) {
      problems.push({
        rule: 'override-without-reason',
        subject: selector,
        detail: 'pnpm.overrides entry without a reason in OVERRIDE_REASONS',
      });
    }
  }
  for (const selector of Object.keys(overrideReasons)) {
    if (overrides[selector] === undefined) {
      problems.push({
        rule: 'reason-without-override',
        subject: selector,
        detail: 'OVERRIDE_REASONS names an override that package.json no longer has',
      });
    }
  }
  return problems;
}

function readOverrides(root: string): Record<string, string> {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    pnpm?: { overrides?: Record<string, string> };
  };
  return pkg.pnpm?.overrides ?? {};
}

function main(): number {
  const root = process.cwd();
  const audit = spawnSync('pnpm', ['audit', '--prod', '--json'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (audit.error) {
    process.stderr.write(`check:audit — could not run pnpm audit: ${audit.error.message}\n`);
    return 1;
  }
  let report: AuditReport;
  try {
    report = parseAuditOutput(audit.stdout, audit.stderr);
  } catch (err) {
    process.stderr.write(
      `check:audit — ${err instanceof Error ? err.message : String(err)}\n` +
        'The check needs the npm registry and does not pass without it. Run it again once ' +
        'the registry answers.\n',
    );
    return 1;
  }

  let inputs: AuditInputs;
  try {
    inputs = {
      overrides: readOverrides(root),
      today: new Date().toISOString().slice(0, 10),
      vex: parseVexDocument(readFileSync(join(root, VEX_PATH), 'utf8')),
      installed: installedPurls(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')),
      products: imageProducts(readFileSync(join(root, IMAGES_WORKFLOW_PATH), 'utf8')),
    };
  } catch (err) {
    process.stderr.write(`check:audit — ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
  const problems = findAuditProblems(report, inputs);
  if (problems.length === 0) {
    process.stdout.write(
      `check:audit — no high or critical advisory in the production dependencies outside ${VEX_PATH}.\n`,
    );
    return 0;
  }
  process.stderr.write(`check:audit — ${problems.length} problem(s):\n\n`);
  for (const problem of problems) {
    process.stderr.write(`  ${problem.rule}  ${problem.subject}\n    ${problem.detail}\n`);
  }
  process.stderr.write(
    '\nWhat to do: docs/dependency-updates.md → "Security advisories". Lists: ' +
      `${VEX_PATH} and OVERRIDE_REASONS in scripts/check-audit.ts.\n`,
  );
  return 1;
}

if (process.argv[1]?.endsWith('check-audit.ts')) {
  process.exit(main());
}
