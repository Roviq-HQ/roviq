/** The id of a builder field's error, for its input's `aria-describedby` while the error is shown. */
export function fieldErrorId(name: string, invalid: boolean) {
  return invalid ? `${name}-error` : undefined;
}
