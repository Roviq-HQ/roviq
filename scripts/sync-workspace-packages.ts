// Keeps the workspace manifests in step with the `@roviq/*` imports in the source.
//
//   pnpm tsx scripts/sync-workspace-packages.ts           writes every manifest
//   pnpm tsx scripts/sync-workspace-packages.ts --check   changes nothing; fails on drift
//
// Every project names the libraries it imports as `workspace:*` dependencies (`devDependencies`
// when only spec and test files import them), so each resolver finds `@roviq/*` the way Node
// does: through the project's own node_modules. Every library lists in `exports` its main entry
// and each sub-path imported somewhere, pointing at source. A library is never a dependency of
// the root package: the built apps would find that link before the built libraries.

import { type Dirent, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';

const SCOPE = '@roviq/';

/** Directories never scanned: installs, build output, caches. */
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'tmp',
  'coverage',
  'playwright-report',
  'test-output',
  'out',
]);
/** The mobile app is a submodule with its own install: its imports are not this workspace's. */
const SEPARATE_ROOTS = new Set(['mobile']);
const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const TEST_FILE =
  /(?:^|\/)__tests__\/|\.(?:spec|test)\.[cm]?[jt]sx?$|(?:^|\/)vitest(?:\.[\w-]+)*\.config\.[cm]?ts$|(?:^|\/)(?:test-setup|global-setup)\.tsx?$/;
/** `vi.<name>('…')` calls whose first argument is a module specifier. */
const VI_MODULE_CALLS = new Set([
  'mock',
  'doMock',
  'unmock',
  'doUnmock',
  'importActual',
  'importMock',
]);

export type DependencyKind = 'dependencies' | 'devDependencies';

export interface Manifest {
  name?: string;
  type?: string;
  main?: string;
  types?: string;
  exports?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  [field: string]: unknown;
}

export interface WorkspacePackage {
  /** Directory relative to the repository root, `/`-separated. */
  dir: string;
  manifest: Manifest;
}

export interface ImportSite {
  /** File relative to the repository root, `/`-separated. */
  file: string;
  specifier: string;
}

/** Every module specifier the file loads: static and dynamic imports, require, vi.mock and friends. */
export function moduleSpecifiers(fileName: string, source: string): string[] {
  const kind = /\.[cm]?tsx$|\.jsx$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, kind);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      found.push(node.moduleReference.expression.text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      found.push(node.argument.literal.text);
    } else if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) {
      found.push(node.name.text);
    } else if (ts.isCallExpression(node) && loadsModule(node.expression)) {
      const [first] = node.arguments;
      if (first && ts.isStringLiteralLike(first)) found.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

function loadsModule(callee: ts.Expression): boolean {
  if (callee.kind === ts.SyntaxKind.ImportKeyword) return true;
  if (ts.isIdentifier(callee)) return callee.text === 'require';
  if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression)) return false;
  const owner = callee.expression.text;
  const member = callee.name.text;
  return (
    (owner === 'require' && member === 'resolve') || (owner === 'vi' && VI_MODULE_CALLS.has(member))
  );
}

/** `@roviq/ui/lib/utils` → `{ name: '@roviq/ui', subpath: './lib/utils' }`; `.` for the main entry. */
export function splitSpecifier(specifier: string): { name: string; subpath: string } {
  const [scope, name, ...rest] = specifier.split('/');
  return { name: `${scope}/${name}`, subpath: rest.length > 0 ? `./${rest.join('/')}` : '.' };
}

export function isTestFile(file: string): boolean {
  return TEST_FILE.test(file);
}

/** The `packages:` globs of pnpm-workspace.yaml. */
export function workspaceGlobs(yaml: string): string[] {
  const globs: string[] = [];
  let inPackages = false;
  for (const line of yaml.split('\n')) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const item = /^\s+-\s+["']?([^"'#\s]+)["']?/.exec(line);
    if (item?.[1]) globs.push(item[1]);
    else if (/^\S/.test(line)) break;
  }
  return globs;
}

/** `libs/**` matches `libs` and every directory below it; `apps/*` one level. */
export function globMatcher(globs: string[]): (dir: string) => boolean {
  const patterns = globs.map((glob) => {
    const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    const source = escaped.replace(/\/\*\*$/, '(?:/.+)?').replace(/\*(?!\))/g, '[^/]+');
    return new RegExp(`^${source}$`);
  });
  return (dir) => patterns.some((pattern) => pattern.test(dir));
}

/** The package directory that owns a file: the deepest package directory above it. */
export function ownerOf(file: string, packageDirs: readonly string[]): string | undefined {
  let best: string | undefined;
  for (const dir of packageDirs) {
    if (file.startsWith(`${dir}/`) && (best === undefined || dir.length > best.length)) best = dir;
  }
  return best;
}

/**
 * The source file a sub-path of a library names: the target already listed in `exports`, or else
 * `src/<sub-path>` as a file, with a `.ts` or `.tsx` extension, or as a directory with an index.
 */
export function entryTarget(
  dir: string,
  subpath: string,
  current: Record<string, string> | undefined,
  fileExists: (path: string) => boolean,
): string | undefined {
  const listed = current?.[subpath];
  if (listed && !listed.includes('*') && fileExists(posix.join(dir, listed))) return listed;
  const base = subpath === '.' ? './src/index' : `./src/${subpath.slice(2)}`;
  const candidates = [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`, base];
  return candidates.find((candidate) => fileExists(posix.join(dir, candidate)));
}

export interface Plan {
  /** Package directory → the manifest it should have. */
  manifests: Map<string, Manifest>;
  errors: string[];
}

interface Needs {
  /** Package directory → the @roviq packages it imports, and how. */
  needs: Map<string, Map<string, DependencyKind>>;
  /** Package name → every sub-path imported from it. */
  subpaths: Map<string, Set<string>>;
}

function collectNeeds(
  packages: readonly WorkspacePackage[],
  sites: readonly ImportSite[],
  errors: string[],
): Needs {
  const byName = new Map<string, WorkspacePackage>();
  for (const pkg of packages) {
    if (pkg.manifest.name) byName.set(pkg.manifest.name, pkg);
  }
  const dirs = packages.map((pkg) => pkg.dir);
  const needs = new Map<string, Map<string, DependencyKind>>();
  const subpaths = new Map<string, Set<string>>();
  for (const { file, specifier } of sites) {
    const { name, subpath } = splitSpecifier(specifier);
    const target = byName.get(name);
    if (!target) {
      errors.push(`${file}: imports ${specifier}, but no workspace package is named ${name}`);
      continue;
    }
    const owner = ownerOf(file, dirs);
    if (owner === undefined) {
      errors.push(
        `${file}: imports ${specifier} from outside every workspace package; the root package lists no @roviq library`,
      );
      continue;
    }
    if (!subpaths.has(name)) subpaths.set(name, new Set(['.']));
    subpaths.get(name)?.add(subpath);
    if (owner === target.dir) continue;

    const kind: DependencyKind = isTestFile(file) ? 'devDependencies' : 'dependencies';
    const ownerNeeds = needs.get(owner) ?? new Map<string, DependencyKind>();
    if (ownerNeeds.get(name) !== 'dependencies') ownerNeeds.set(name, kind);
    needs.set(owner, ownerNeeds);
  }
  return { needs, subpaths };
}

function plannedDependencies(
  pkg: WorkspacePackage,
  ownerNeeds: ReadonlyMap<string, DependencyKind>,
  next: Manifest,
): void {
  for (const kind of ['dependencies', 'devDependencies'] as const) {
    const kept = Object.entries(pkg.manifest[kind] ?? {}).filter(([dep]) => !dep.startsWith(SCOPE));
    const added = [...ownerNeeds]
      .filter(([, needed]) => needed === kind)
      .map(([dep]): [string, string] => [dep, 'workspace:*']);
    const all = [...kept, ...added].sort(([a], [b]) => a.localeCompare(b));
    if (all.length > 0) next[kind] = Object.fromEntries(all);
    else delete next[kind];
  }
}

function plannedExports(
  pkg: WorkspacePackage,
  name: string,
  used: readonly string[],
  fileExists: (path: string) => boolean,
  errors: string[],
): Record<string, string> {
  const ordered = ['.', ...used.filter((subpath) => subpath !== '.').sort()];
  const entries: [string, string][] = [];
  for (const subpath of ordered) {
    const target = entryTarget(pkg.dir, subpath, pkg.manifest.exports, fileExists);
    if (target) entries.push([subpath, target]);
    else if (subpath !== '.' || used.includes('.')) {
      errors.push(
        `${name}${subpath === '.' ? '' : subpath.slice(1)}: no source file under ${pkg.dir}/src serves this import`,
      );
    }
  }
  entries.push(['./package.json', './package.json']);
  return Object.fromEntries(entries);
}

/** Works out every manifest from the packages and the import sites. Pure: the caller writes. */
export function planManifests(
  packages: readonly WorkspacePackage[],
  sites: readonly ImportSite[],
  fileExists: (path: string) => boolean,
): Plan {
  const errors: string[] = [];
  const { needs, subpaths } = collectNeeds(packages, sites, errors);
  const manifests = new Map<string, Manifest>();
  for (const pkg of packages) {
    const next: Manifest = { ...pkg.manifest };
    plannedDependencies(pkg, needs.get(pkg.dir) ?? new Map(), next);
    const name = pkg.manifest.name;
    if (name?.startsWith(SCOPE)) {
      const used = [...(subpaths.get(name) ?? new Set(['.']))];
      delete next.main;
      delete next.types;
      next.exports = plannedExports(pkg, name, used, fileExists, errors);
    }
    manifests.set(pkg.dir, orderFields(next));
  }
  return { manifests, errors };
}

const FIELD_ORDER = [
  'name',
  'version',
  'private',
  'license',
  'type',
  'exports',
  'dependencies',
  'devDependencies',
];

function orderFields(manifest: Manifest): Manifest {
  const ordered: Manifest = {};
  for (const field of FIELD_ORDER) {
    if (manifest[field] !== undefined) ordered[field] = manifest[field];
  }
  for (const [field, value] of Object.entries(manifest)) {
    if (!(field in ordered)) ordered[field] = value;
  }
  return ordered;
}

function dependencyDrift(dir: string, current: Manifest, planned: Manifest): string[] {
  const drift: string[] = [];
  for (const kind of ['dependencies', 'devDependencies'] as const) {
    const have = current[kind] ?? {};
    const want = planned[kind] ?? {};
    for (const dep of Object.keys(want).filter((dep) => dep.startsWith(SCOPE))) {
      if (have[dep] !== want[dep])
        drift.push(`${dir}: imports ${dep} but does not list it in ${kind}`);
    }
    for (const dep of Object.keys(have).filter((dep) => dep.startsWith(SCOPE))) {
      if (!(dep in want))
        drift.push(`${dir}: lists ${dep} in ${kind} but does not import it there`);
    }
  }
  return drift;
}

function exportsDrift(dir: string, current: Manifest, want: Record<string, string>): string[] {
  const drift: string[] = [];
  const have = current.exports ?? {};
  for (const [subpath, target] of Object.entries(want)) {
    if (have[subpath] !== target) {
      drift.push(`${dir}: exports has no "${subpath}": "${target}" entry`);
    }
  }
  for (const subpath of Object.keys(have).filter((subpath) => !(subpath in want))) {
    drift.push(`${dir}: exports lists "${subpath}", which nothing imports`);
  }
  for (const field of ['main', 'types'] as const) {
    if (current[field] !== undefined)
      drift.push(`${dir}: "${field}" is set; exports is the one list of entries`);
  }
  return drift;
}

/** What differs between a manifest on disk and the planned one, in words. */
export function describeDrift(dir: string, current: Manifest, planned: Manifest): string[] {
  const drift = dependencyDrift(dir, current, planned);
  if (planned.exports) drift.push(...exportsDrift(dir, current, planned.exports));
  return drift;
}

interface Scan {
  packages: WorkspacePackage[];
  sites: ImportSite[];
}

function scanRepository(root: string): Scan {
  const matches = globMatcher(
    workspaceGlobs(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')),
  );
  const packages: WorkspacePackage[] = [];
  const files: string[] = [];
  const walk = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const rel = dir === '' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.') || SEPARATE_ROOTS.has(rel)) {
          continue;
        }
        walk(rel);
      } else if (entry.name === 'package.json' && dir !== '' && matches(dir)) {
        packages.push({ dir, manifest: JSON.parse(readFileSync(join(root, rel), 'utf8')) });
      } else if (CODE_FILE.test(entry.name)) {
        files.push(rel);
      }
    }
  };
  walk('');

  const sites: ImportSite[] = [];
  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8');
    if (!source.includes(SCOPE)) continue;
    for (const specifier of moduleSpecifiers(file, source)) {
      if (specifier.startsWith(SCOPE)) sites.push({ file, specifier });
    }
  }
  packages.sort((a, b) => a.dir.localeCompare(b.dir));
  return { packages, sites };
}

function main(): number {
  const root = process.cwd();
  const check = process.argv.includes('--check');
  const { packages, sites } = scanRepository(root);
  const plan = planManifests(packages, sites, (path) => existsSync(join(root, path)));

  const drift: string[] = [];
  for (const pkg of packages) {
    const planned = plan.manifests.get(pkg.dir);
    if (!planned) continue;
    const text = `${JSON.stringify(planned, null, 2)}\n`;
    if (text === readFileSync(join(root, pkg.dir, 'package.json'), 'utf8')) continue;
    if (check) drift.push(...describeDrift(pkg.dir, pkg.manifest, planned));
    else writeFileSync(join(root, pkg.dir, 'package.json'), text);
  }

  const problems = [...plan.errors, ...drift];
  if (problems.length > 0) {
    process.stderr.write(
      `check:workspace-packages — ${problems.length} problem(s):\n\n${problems.map((p) => `  ${p}`).join('\n')}\n\n` +
        (drift.length > 0
          ? 'Run `pnpx tsx scripts/sync-workspace-packages.ts`, then `pnpm install`.\n'
          : ''),
    );
    return 1;
  }
  process.stdout.write(
    `check:workspace-packages — ${packages.length} workspace packages list the ${sites.length} @roviq import(s) they make.\n`,
  );
  return 0;
}

if (process.argv[1]?.endsWith('sync-workspace-packages.ts')) {
  process.exit(main());
}
