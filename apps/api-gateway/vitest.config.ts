import { defineConfig, mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

export default mergeConfig(
  shared,
  defineConfig({
    test: {
      include: ['src/**/*.spec.ts', '../../ee/apps/api-gateway/src/**/*.spec.ts'],
      exclude: [
        '**/*.integration.spec.ts',
        '**/*.api-e2e.spec.ts',
        '**/node_modules/**',
        '../../ee/apps/api-gateway/src/**/*.integration.spec.ts',
      ],
    },
  }),
);
