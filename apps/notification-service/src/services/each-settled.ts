/**
 * Runs `handle` for every item in order, also after one failed, and then throws what failed: one
 * database error must not keep the rest of a webhook call from being handled. The provider sends
 * a failed call again, so every item is safe to handle twice.
 */
export async function eachSettled<T>(
  items: Iterable<T>,
  handle: (item: T) => Promise<void>,
): Promise<void> {
  const errors: unknown[] = [];
  for (const item of items) {
    try {
      await handle(item);
    } catch (err) {
      if (err instanceof AggregateError) errors.push(...err.errors);
      else errors.push(err);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, `${errors.length} items failed`);
}
