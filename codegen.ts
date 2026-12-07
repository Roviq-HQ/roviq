import type { CodegenConfig } from '@graphql-codegen/cli';
import { assertGatewayEdition, GatewayEditionError } from './scripts/lib/codegen-edition';

// The package script sources scripts/instance-env.sh, so API_GATEWAY_PORT is this instance's.
const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? `http://localhost:${process.env.API_GATEWAY_PORT ?? '3005'}`;
const LIVE_SCHEMA = `${API_URL}/api/graphql`;
const LOCAL_SCHEMA = 'libs/frontend/graphql/src/generated/schema.graphql';

// CI has no running gateway — use the committed schema.graphql file instead
const SCHEMA_SOURCE = process.env.CI ? LOCAL_SCHEMA : LIVE_SCHEMA;

// Codegen does not print an error thrown by a hook, so the message is printed here.
async function requireEnterpriseGateway(): Promise<void> {
  try {
    await assertGatewayEdition(fetch, LIVE_SCHEMA);
  } catch (err) {
    if (err instanceof GatewayEditionError) console.error(`\n${err.message}\n`);
    throw err;
  }
}

const sharedConfig = {
  dedupeFragments: true,
  enumsAsTypes: true,
  maybeValue: 'T | null',
  avoidOptionals: {
    field: true, // Output: actorName: string | null (not actorName?: ...)
    inputValue: false, // Inputs: keep optional fields optional
    object: false,
    defaultValue: false,
  },
  scalars: {
    DateTime: 'string',
    DateOnly: 'string',
    BigInt: 'string',
    JSON: 'Record<string, unknown>',
    JSONObject: 'Record<string, unknown>',
    I18nText: 'import("@roviq/i18n").I18nText',
  },
  skipTypename: false,
};

const config: CodegenConfig = {
  overwrite: true,
  schema: SCHEMA_SOURCE,
  hooks: SCHEMA_SOURCE === LIVE_SCHEMA ? { afterStart: requireEnterpriseGateway } : {},
  documents: ['apps/web/src/**/*.{ts,tsx}'],

  generates: {
    // 1. Download schema for offline use / CI
    'libs/frontend/graphql/src/generated/schema.graphql': {
      plugins: ['schema-ast'],
    },

    // 2. Base types from schema (shared across all operations)
    'libs/frontend/graphql/src/generated/graphql.ts': {
      plugins: ['typescript'],
      config: sharedConfig,
    },

    // 3. Near-operation-file: generates .generated.ts next to each file with gql tags
    //    Exports TypedDocumentNode constants — useQuery(DOC) is fully typed automatically
    'apps/': {
      preset: 'near-operation-file',
      presetConfig: {
        extension: '.generated.ts',
        baseTypesPath: '~@roviq/graphql/generated',
      },
      plugins: ['typescript-operations', 'typed-document-node'],
      config: sharedConfig,
    },

    // 4. E2E API operations: single bundle of TypedDocumentNode constants
    //    consumed by api-gateway-e2e specs. Drift gated by check:codegen-drift.
    //    The `add` plugin re-exports the base types from @roviq/graphql so the
    //    operation typings (Exact, Scalars, InputMaybe, all input/output types)
    //    resolve without duplicating the schema-derived types here.
    'e2e/api-gateway-e2e/src/__generated__/graphql.ts': {
      documents: ['e2e/api-gateway-e2e/src/operations/**/*.graphql'],
      plugins: [
        {
          add: {
            content:
              "import type * as Types from '@roviq/graphql/generated';\nexport type { Types };\n",
          },
        },
        'typescript-operations',
        'typed-document-node',
      ],
      config: {
        ...sharedConfig,
        namespacedImportName: 'Types',
        baseTypesPath: '@roviq/graphql/generated',
      },
    },
  },
};

export default config;
