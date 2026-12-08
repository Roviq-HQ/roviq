'use client';

import type { AnyFieldApi, DeepKeys, DeepKeysOfType, DeepValue } from '@tanstack/react-form';
import type { ReactNode } from 'react';
import type { FormHost } from './form-host';

/**
 * Render-prop helpers surfaced by `FieldArray`. Thin wrappers over the
 * equivalent `arrayField.*` methods so consumers don't reach into
 * `arrayField.state.value` / `arrayField.pushValue` directly.
 */
export interface FieldArrayHelpers<TItem> {
  /** The current array. */
  rows: ReadonlyArray<TItem>;
  push: (item: TItem) => void;
  remove: (index: number) => void;
  move: (from: number, to: number) => void;
  swap: (a: number, b: number) => void;
  replace: (index: number, item: TItem) => void;
  insert: (index: number, item: TItem) => void;
  clear: () => void;
  /** Underlying TanStack field API — use for meta errors on the array itself. */
  field: AnyFieldApi;
}

/** Path of an array field in `TValues`. */
type ArrayFieldName<TValues> = DeepKeys<TValues> &
  DeepKeysOfType<TValues, ReadonlyArray<unknown> | null | undefined>;

/** The item type of the array field `TName`. */
type ArrayFieldItem<TValues, TName extends ArrayFieldName<TValues>> =
  NonNullable<DeepValue<TValues, TName>> extends ReadonlyArray<infer TItem> ? TItem : never;

export interface FieldArrayProps<TValues, TName extends ArrayFieldName<TValues>> {
  /** The form instance returned from `useAppForm()`. */
  form: FormHost<TValues>;
  /** Path of an array field in the form's values (e.g. `contacts`, `terms`, `shifts.timings`). */
  name: TName;
  /** Render-prop receiving `{ rows, push, remove, move, swap, replace, insert, clear, field }`. */
  children: (helpers: FieldArrayHelpers<ArrayFieldItem<TValues, TName>>) => ReactNode;
}

/**
 * Stable render-prop wrapper for array-of-objects form fields (contacts,
 * phones, terms, shifts, documents). Thin layer over TanStack Form's
 * `<form.Field mode="array">` that presents a consistent `{ rows, push,
 * remove, move, swap }` API across the codebase so array builders all read
 * the same way.
 *
 * Does not add runtime behaviour. The item type comes from the named field.
 *
 * Usage:
 * ```tsx
 * <FieldArray form={form} name="contacts">
 *   {({ rows, push, remove }) => (
 *     <>
 *       {rows.map((_, index) => (
 *         <div key={index}>
 *           <form.AppField name={`contacts[${index}].label` as const}>
 *             {(field) => <field.TextField label="Label" />}
 *           </form.AppField>
 *           <Button onClick={() => remove(index)}>Remove</Button>
 *         </div>
 *       ))}
 *       <Button onClick={() => push({ label: '', value: '' })}>Add</Button>
 *     </>
 *   )}
 * </FieldArray>
 * ```
 */
export function FieldArray<TValues, TName extends ArrayFieldName<TValues>>({
  form,
  name,
  children,
}: FieldArrayProps<TValues, TName>) {
  type TItem = ArrayFieldItem<TValues, TName>;
  return (
    <form.Field name={name} mode="array">
      {(field: AnyFieldApi) => {
        const rows = (field.state.value ?? []) as ReadonlyArray<TItem>;
        const helpers: FieldArrayHelpers<TItem> = {
          rows,
          push: (item) => field.pushValue(item),
          remove: (index) => field.removeValue(index),
          move: (from, to) => field.moveValue(from, to),
          swap: (a, b) => field.swapValues(a, b),
          replace: (index, item) => field.replaceValue(index, item),
          insert: (index, item) => field.insertValue(index, item),
          clear: () => field.setValue([] as TItem[]),
          field,
        };
        return <>{children(helpers)}</>;
      }}
    </form.Field>
  );
}
