'use client';

import { FEATURE_KEYS, type FeatureKey, isFeatureKey } from '@roviq/common-types';
import { gql, onFeatureUnavailable, useQuery } from '@roviq/graphql';
import { createContext, type ReactNode, useContext, useEffect, useMemo } from 'react';
import { MyFeaturesDocument } from './features-provider.generated';

export const MY_FEATURES = gql`
  query MyFeatures {
    myFeatures
  }
`;

export interface FeaturesState {
  /** The institute's paid keys; null while the first answer is awaited. */
  features: readonly FeatureKey[] | null;
  refetch: () => void;
}

export const FeaturesContext = createContext<FeaturesState | null>(null);

/**
 * Loads the paid features of the signed-in institute and keeps them current: on window focus,
 * after a subscription change (`useInstituteBillingRealtime` refetches `MyFeatures`) and after
 * any operation the server refused with FEATURE_NOT_AVAILABLE.
 */
export function FeaturesProvider({ children }: { children: ReactNode }) {
  const { data, error, refetch } = useQuery(MyFeaturesDocument, {
    fetchPolicy: 'cache-and-network',
    notifyOnNetworkStatusChange: false,
  });

  useEffect(() => {
    const reload = () => {
      void refetch();
    };
    window.addEventListener('focus', reload);
    const stop = onFeatureUnavailable(reload);
    return () => {
      window.removeEventListener('focus', reload);
      stop();
    };
  }, [refetch]);

  const value = useMemo<FeaturesState>(() => {
    // The server refuses every gated operation itself, so a failed read hides nothing.
    const features = data ? data.myFeatures.filter(isFeatureKey) : error ? FEATURE_KEYS : null;
    return {
      features,
      refetch: () => {
        void refetch();
      },
    };
  }, [data, error, refetch]);

  return <FeaturesContext.Provider value={value}>{children}</FeaturesContext.Provider>;
}

export function useFeatures(): FeaturesState {
  const state = useContext(FeaturesContext);
  if (!state) throw new Error('useFeatures needs a FeaturesProvider');
  return state;
}

/** `loading` until the institute's features are known, then whether it has `key`. */
export function useFeature(key: FeatureKey): 'loading' | 'on' | 'off' {
  const { features } = useFeatures();
  if (!features) return 'loading';
  return features.includes(key) ? 'on' : 'off';
}
