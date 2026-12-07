/**
 * Codegen validates every document under `apps/web/src`, and the billing documents need the
 * Enterprise Edition schema. A gateway started without EE serves a schema that lacks them, and
 * codegen then fails on each billing document with no hint at the cause.
 */

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export const NOT_EE_MESSAGE =
  'The API gateway runs without the Enterprise Edition, so its schema lacks the billing ' +
  'operations that apps/web uses. Set ROVIQ_EE=true and NEXT_PUBLIC_ROVIQ_EE=true in .env, ' +
  'then restart Tilt (pnpm tilt down, pnpm tilt up): .env is read only when Tilt starts.';

export class GatewayEditionError extends Error {
  constructor() {
    super(NOT_EE_MESSAGE);
    this.name = 'GatewayEditionError';
  }
}

/**
 * Throws `GatewayEditionError` when the gateway at `graphqlUrl` names an edition other than `ee`.
 * An unreachable gateway or an answer without an edition returns: codegen's own schema request
 * reports that.
 */
export async function assertGatewayEdition(fetchFn: FetchLike, graphqlUrl: string): Promise<void> {
  let body: unknown;
  try {
    const response = await fetchFn(graphqlUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '{ edition }' }),
    });
    body = await response.json();
  } catch {
    return;
  }
  const edition = editionOf(body);
  if (typeof edition === 'string' && edition !== 'ee') throw new GatewayEditionError();
}

function editionOf(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || !('data' in body)) return undefined;
  const { data } = body;
  if (typeof data !== 'object' || data === null || !('edition' in data)) return undefined;
  return data.edition;
}
