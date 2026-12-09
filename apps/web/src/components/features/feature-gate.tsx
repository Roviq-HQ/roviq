'use client';

import type { FeatureKey } from '@roviq/common-types';
import type { ReactNode } from 'react';
import { useFeature } from './features-provider';

/**
 * Renders `children` only when the institute has the paid feature, so a locked institute fires
 * none of its requests; `fallback` otherwise. Nothing renders while the features load.
 */
export function FeatureGate({
  feature,
  fallback = null,
  children,
}: {
  feature: FeatureKey;
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const state = useFeature(feature);
  if (state === 'loading') return null;
  return state === 'on' ? children : fallback;
}
