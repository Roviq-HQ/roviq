'use client';

import { createMongoAbility } from '@casl/ability';
import { type CanProps, AbilityProvider as CaslAbilityProvider, Can as CaslCan } from '@casl/react';
import type { AbilityRule, AppAbility } from '@roviq/common-types';
import * as React from 'react';
import { createContext, useContext } from 'react';

const defaultAbility = createMongoAbility<AppAbility>([]);

export const AbilityContext = createContext<AppAbility>(defaultAbility);

/**
 * CASL's `<Can>` for the ability of `AbilityContext`. CASL's own component reads its own
 * context, so each use hands it this one's ability: a test or a page that provides
 * `AbilityContext` directly is then covered too.
 */
export function Can(props: CanProps<AppAbility>) {
  const ability = useContext(AbilityContext);
  return (
    <CaslAbilityProvider value={ability}>
      <CaslCan<AppAbility> {...props} />
    </CaslAbilityProvider>
  );
}

export function useAbility(): AppAbility {
  return useContext(AbilityContext);
}

interface AbilityProviderProps {
  rules: AbilityRule[];
  children: React.ReactNode;
}

export function AbilityProvider({ rules, children }: AbilityProviderProps) {
  const ability = React.useMemo(() => createMongoAbility<AppAbility>(rules), [rules]);

  return <AbilityContext.Provider value={ability}>{children}</AbilityContext.Provider>;
}
