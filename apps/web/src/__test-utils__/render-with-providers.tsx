import '@testing-library/jest-dom/vitest';
import { MockedProvider, type MockedProviderProps } from '@apollo/client/testing/react';
import { createMongoAbility, type RawRuleOf } from '@casl/ability';
import { type AppAbility, FEATURE_KEYS, type FeatureKey } from '@roviq/common-types';
import type { Locale } from '@roviq/i18n';
import { AbilityContext } from '@roviq/ui';
import { type RenderResult, render } from '@testing-library/react';
import { FeaturesContext } from '@web/components/features/features-provider';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';

import { getLocaleMessages } from '../i18n/messages';

/**
 * Shared test wrapper for apps/web component tests.
 *
 * Provides:
 * - NextIntlClientProvider with the full locale message bundle by default
 *   (same loader as production). Per-test `messages` overrides are merged on
 *   top — pass them only to inject custom strings for a specific test, never
 *   to opt in to a namespace.
 * - `onError` throws on any MISSING_MESSAGE / MISSING_FORMAT so tests fail
 *   loudly instead of writing warnings to stderr.
 * - AbilityContext.Provider with a permissive (or supplied) ability so any
 *   `<Can>` / `useAbility()` checks pass without wiring CASL.
 * - MockedProvider for Apollo. Defaults to an empty mocks array — most form
 *   specs mock the `use-*.ts` hook module directly via vi.mock(), so the
 *   provider just needs to exist for any nested Apollo consumers.
 */
export interface RenderWithProvidersOptions {
  /** Extra messages merged on top of the full default bundle for this locale. */
  messages?: Record<string, unknown>;
  locale?: Locale;
  abilityRules?: RawRuleOf<AppAbility>[];
  /** Apollo MockedProvider mocks. Defaults to empty array. */
  apolloMocks?: MockedProviderProps['mocks'];
  /** Replaces the mocks with a link of the test's own, e.g. to push subscription events. */
  apolloLink?: MockedProviderProps['link'];
  /** Replaces the plain cache, e.g. with the app's own (`createApolloCache`). */
  apolloCache?: MockedProviderProps['cache'];
  /** Paid features of the institute; default every key, null while loading. */
  features?: readonly FeatureKey[] | null;
}

const noRefetch = () => undefined;

const PERMISSIVE_RULES: RawRuleOf<AppAbility>[] = [{ action: 'manage', subject: 'all' }];

interface TestProvidersProps {
  children: ReactNode;
  locale: Locale;
  messages: Record<string, unknown>;
  ability: AppAbility;
  apolloMocks: MockedProviderProps['mocks'];
  apolloLink: MockedProviderProps['link'];
  apolloCache: MockedProviderProps['cache'];
  features: readonly FeatureKey[] | null;
}

function TestProviders({
  children,
  locale,
  messages,
  ability,
  apolloMocks,
  apolloLink,
  apolloCache,
  features,
}: TestProvidersProps) {
  return (
    <MockedProvider
      mocks={apolloMocks}
      link={apolloLink}
      cache={apolloCache}
      // Its ten-second timer outlives the test environment of a slow file.
      devtools={{ enabled: false }}
    >
      <NextIntlClientProvider
        locale={locale}
        messages={messages}
        timeZone="Asia/Kolkata"
        onError={(error) => {
          // Throw on any i18n error so tests fail loudly instead of writing
          // to stderr. Covers MISSING_MESSAGE, INSUFFICIENT_PATH,
          // MISSING_FORMAT, INVALID_MESSAGE, etc.
          throw error;
        }}
      >
        <AbilityContext.Provider value={ability}>
          <FeaturesContext.Provider value={{ features, refetch: noRefetch }}>
            {children}
          </FeaturesContext.Provider>
        </AbilityContext.Provider>
      </NextIntlClientProvider>
    </MockedProvider>
  );
}

export function renderWithProviders(
  ui: ReactElement,
  options: RenderWithProvidersOptions = {},
): RenderResult {
  const {
    messages: overrideMessages,
    locale = 'en',
    abilityRules = PERMISSIVE_RULES,
    apolloMocks = [],
    apolloLink,
    apolloCache,
    features = FEATURE_KEYS,
  } = options;

  const providers = {
    locale,
    messages: { ...getLocaleMessages(locale), ...(overrideMessages ?? {}) },
    ability: createMongoAbility<AppAbility>(abilityRules),
    apolloMocks,
    apolloLink,
    apolloCache,
    features,
  };

  return render(ui, {
    wrapper: ({ children }) => <TestProviders {...providers}>{children}</TestProviders>,
  });
}
