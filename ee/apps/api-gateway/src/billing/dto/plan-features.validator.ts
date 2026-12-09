import { isFeatureKey } from '@roviq/common-types';
import { registerDecorator } from 'class-validator';

/** True when `features` lists catalogue keys only, each once. */
export function isValidPlanFeatures(features: unknown): boolean {
  if (!Array.isArray(features)) return false;
  const keys = features.filter(
    (key): key is string => typeof key === 'string' && isFeatureKey(key),
  );
  return keys.length === features.length && new Set(keys).size === keys.length;
}

/** Refuses plan entitlements whose `features` holds an unknown or repeated key. */
export function HasCatalogueFeatures() {
  return (target: object, propertyName: string) => {
    registerDecorator({
      name: 'hasCatalogueFeatures',
      target: target.constructor,
      propertyName,
      validator: {
        validate: (value: unknown) =>
          typeof value === 'object' &&
          value !== null &&
          'features' in value &&
          isValidPlanFeatures(value.features),
        defaultMessage: () =>
          `${propertyName}.features must list known paid feature keys, each once`,
      },
    });
  };
}
