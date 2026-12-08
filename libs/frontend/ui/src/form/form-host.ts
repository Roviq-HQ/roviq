import type { AnyFieldApi, DeepKeys } from '@tanstack/react-form';
import type { ReactNode } from 'react';

/** Props of `form.Field` as a form part uses it: one field, its API given to `children`. */
interface FormHostFieldProps<TValues> {
  name: DeepKeys<TValues>;
  mode?: 'value' | 'array';
  children: (field: AnyFieldApi) => ReactNode;
}

/**
 * The part of a `useAppForm()` form that a form part needs to render fields by name, typed by the
 * values the part names. Any form whose values hold those is accepted, and a name the form lacks
 * fails to compile. A part that also reads or sets values is a `withFieldGroup`.
 */
export interface FormHost<TValues> {
  state: { values: TValues };
  // `form.Field` may return a promise in TanStack's types.
  Field: (props: FormHostFieldProps<TValues>) => ReactNode | Promise<ReactNode>;
}
