import type { KnipConfig } from 'knip';

const LIBRARY_ENTRIES = [
  'src/index.ts',
  'src/**/index.ts',
  '**/*.spec.{ts,tsx}',
  'vitest*.config.ts',
];

// Knip reads CSS only in a workspace that lists Tailwind itself. The web app's stylesheet
// (and the UI library stylesheet it imports) reach Tailwind, tw-animate-css and shadcn, which
// the root package lists; this compiler lets every workspace see those imports.
const CSS_IMPORT = /@(?:import|plugin|config|reference)\s+['"]([^'"]+)['"]/g;
const css = (text: string): string =>
  [...text.matchAll(CSS_IMPORT)].map(([, specifier]) => `import '${specifier}';`).join('\n');

const BACKEND_APP = {
  entry: ['src/main.ts', 'vitest.config.ts', '**/*.spec.ts'],
  project: ['**/*.ts'],
};

const config: KnipConfig = {
  workspaces: {
    '.': {
      entry: ['e2e/*.ts', 'e2e/cross-portal/**/*.ts', 'docker/*.cjs', 'vitest*.ts'],
      project: ['e2e/*.ts', 'e2e/cross-portal/**/*.ts'],
    },
    'apps/web': {
      entry: [
        'src/app/**/{page,layout,loading,error,not-found,global-not-found,route,template,default}.{ts,tsx}',
        'src/{middleware,proxy,instrumentation}.ts',
        '**/*.spec.{ts,tsx}',
      ],
      project: ['**/*.{ts,tsx,js,css}'],
    },
    'apps/api-gateway': BACKEND_APP,
    'apps/notification-service': BACKEND_APP,
    'e2e/*': { entry: ['**/*.{ts,tsx}'], project: ['**/*.ts'] },
    scripts: {
      entry: ['**/*.{ts,sh}'],
      project: ['**/*.ts'],
      // `pnpm codegen` in check-codegen-drift.ts runs the root package's script.
      ignoreBinaries: ['codegen'],
    },
    tests: { entry: ['**/*.ts'], project: ['**/*.ts'] },
    'libs/frontend/graphql': {
      entry: LIBRARY_ENTRIES,
      project: ['src/**/*.{ts,tsx}'],
      // The generated operation types (ignored below) import I18nText from it.
      ignoreDependencies: ['@roviq/i18n'],
    },
    'libs/**': {
      entry: [...LIBRARY_ENTRIES, 'drizzle.config.ts'],
      project: ['src/**/*.{ts,tsx,css}'],
    },
    'ee/**': { entry: LIBRARY_ENTRIES, project: ['src/**/*.{ts,tsx}'] },
  },
  compilers: { css },
  // mobile/ is another repository with its own package.json; its imports are not this workspace's.
  ignore: ['**/*.generated.ts', '**/generated/**', 'mobile/**'],
  ignoreDependencies: [
    '@as-integrations/express5',
    '@opentelemetry/core',
    '@tailwindcss/postcss',
    'axios',
    'lint-staged',
    'pino-pretty',
    'postcss',
    'tslib',
    'typescript-7',
  ],
  ignoreBinaries: ['tilt'],
};

export default config;
