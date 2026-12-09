import { Reflector } from '@nestjs/core';
import type { FeatureKey } from '@roviq/common-types';

/**
 * Marks an institute-scope operation, or every operation of a resolver, as part of a paid
 * feature. `FeatureGuard` refuses it for an institute that does not have the key. An operation
 * without it is basic and open to every institute.
 */
export const RequiresFeature = Reflector.createDecorator<FeatureKey>();
