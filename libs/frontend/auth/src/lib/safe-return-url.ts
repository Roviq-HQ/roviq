// Stands in for the page's own origin: only whether the value stays on it matters.
const SAME_ORIGIN = 'http://return-url.invalid';

/** A control character, a space or a backslash: a browser drops or rewrites these in a URL. */
function hasRewrittenCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

/**
 * Post-auth redirect targets (the `returnUrl` query param) must be same-origin paths. Returns
 * the path with its query and fragment when it is one, else `null` so callers fall back to their
 * own default. The value is resolved the way a browser resolves it, so anything that would
 * leave the origin is refused, whatever its spelling.
 */
export function sanitizeReturnUrl(raw: string | null | undefined): string | null {
  if (!raw?.startsWith('/') || raw.startsWith('//') || hasRewrittenCharacter(raw)) return null;
  let resolved: URL;
  try {
    resolved = new URL(raw, SAME_ORIGIN);
  } catch {
    return null;
  }
  // Resolving removes dot segments, so `/.//host` comes out as `//host`: check the result too.
  if (resolved.origin !== SAME_ORIGIN || resolved.pathname.startsWith('//')) return null;
  return `${resolved.pathname}${resolved.search}${resolved.hash}`;
}
