// Imported by the telemetry preload (through span-fields.ts): it must import no package the SDK
// instruments. A package loaded before the SDK starts is never patched.

const HIDDEN_VALUES = '[values not logged]';

/** What some PostgreSQL messages quote: the value that could not be read. */
const QUOTED_INPUT =
  /((?:invalid input syntax for type|invalid input value for enum|value out of range)\b[^\n]*?: )"[\s\S]*"/g;
const QUOTED_RANGE = /\bvalue "[^"]*" (is out of range for type)/g;

function withoutQuotedInput(text: string): string {
  return text
    .replace(QUOTED_INPUT, `$1${HIDDEN_VALUES}`)
    .replace(QUOTED_RANGE, `value ${HIDDEN_VALUES} $1`);
}

const PARAMS = '\nparams: ';

/**
 * Remove the values a database driver puts in an error message: the parameters of a failed query
 * (`Failed query: …\nparams: …`, to the end of the text) and an input the database quotes. The
 * statement with its placeholders stays. A value may hold any text, so nothing after the
 * parameters is kept; for a stack use `stackWithoutQueryValues`.
 */
export function withoutQueryValues(text: string): string {
  const start = text.indexOf(PARAMS);
  if (start === -1) return withoutQuotedInput(text);
  return `${withoutQuotedInput(text.slice(0, start))}${PARAMS}${HIDDEN_VALUES}`;
}

/** The lines a stack ends with. */
const TRAILING_FRAMES = /(?:\n {4}at [^\n]*)+\s*$/;

/**
 * The same for a stack: its frames stay. With the error's own message the frames are what follows
 * it; without, the lines at the end that read as frames.
 */
export function stackWithoutQueryValues(stack: string, message?: string): string {
  const at = message ? stack.indexOf(message) : -1;
  if (message && at !== -1) {
    const end = at + message.length;
    return `${stack.slice(0, at)}${withoutQueryValues(message)}${stack.slice(end)}`;
  }
  const frames = TRAILING_FRAMES.exec(stack)?.[0] ?? '';
  return `${withoutQueryValues(stack.slice(0, stack.length - frames.length))}${frames}`;
}

export function withoutQueryValuesIn(value: unknown): unknown {
  return typeof value === 'string' ? withoutQueryValues(value) : value;
}
