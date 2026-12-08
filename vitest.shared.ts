import { defineConfig } from 'vitest/config';

/**
 * Shared base config imported by per-project vitest.config.ts files via
 * mergeConfig(). Cannot extend the root vitest.config.ts directly because
 * the root has `test.projects` and projects cannot inherit a `projects`
 * configuration recursively.
 *
 * `@roviq/*` resolves like any package: through the project's node_modules
 * link and the library's `exports`. `tsconfigPaths` serves the `@web/*` aliases.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  // The backend libraries use legacy decorators.
  oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } },
  test: {
    environment: 'node',
    globals: false,
    restoreMocks: true,
  },
});
