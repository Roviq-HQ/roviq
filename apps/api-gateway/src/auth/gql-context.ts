export interface GqlContext {
  req: {
    correlationId: string;
    ip: string;
    headers: Record<string, string | string[] | undefined>;
  };
}

export interface RequestMeta {
  ip: string;
  userAgent: string | undefined;
  /** The device's own name for itself, from the `x-roviq-device` header. */
  deviceInfo: string | undefined;
}

/** The longest device name kept on a session. */
export const DEVICE_NAME_MAX_LENGTH = 120;

/**
 * A client names its device in `x-roviq-device` ("Pixel 7, Android 14, app 1.2.0"). The value is
 * shown back to the account's owner in the list of sessions, so it is cut to one short line.
 */
export function deviceNameFrom(header: string | string[] | undefined): string | undefined {
  if (typeof header !== 'string') return undefined;
  const name = header
    .replace(/\p{Cc}/gu, '')
    .trim()
    .slice(0, DEVICE_NAME_MAX_LENGTH)
    .trim();
  return name === '' ? undefined : name;
}

export function extractMeta(ctx: GqlContext): RequestMeta {
  return {
    ip: ctx.req.ip,
    userAgent: ctx.req.headers['user-agent'] as string | undefined,
    deviceInfo: deviceNameFrom(ctx.req.headers['x-roviq-device']),
  };
}
