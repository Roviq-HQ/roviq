import { describe, expect, it, vi } from 'vitest';
import {
  assertGatewayEdition,
  type FetchLike,
  GatewayEditionError,
  NOT_EE_MESSAGE,
} from '../lib/codegen-edition';

const URL = 'http://localhost:3005/api/graphql';

function answering(body: unknown) {
  return vi.fn<FetchLike>(async () => new Response(JSON.stringify(body)));
}

describe('assertGatewayEdition', () => {
  it('should pass when the gateway runs the Enterprise Edition', async () => {
    const fetchFn = answering({ data: { edition: 'ee' } });

    await expect(assertGatewayEdition(fetchFn, URL)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith(URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '{ edition }' }),
    });
  });

  it('should stop with the EE message when the gateway runs the Community Edition', async () => {
    const fetchFn = answering({ data: { edition: 'ce' } });

    const result = assertGatewayEdition(fetchFn, URL);

    await expect(result).rejects.toBeInstanceOf(GatewayEditionError);
    await expect(result).rejects.toThrow(NOT_EE_MESSAGE);
  });

  it('should name what to set and that Tilt must restart', () => {
    expect(NOT_EE_MESSAGE).toContain('ROVIQ_EE=true and NEXT_PUBLIC_ROVIQ_EE=true in .env');
    expect(NOT_EE_MESSAGE).toContain('restart Tilt');
  });

  it('should leave an unreachable gateway to codegen', async () => {
    const fetchFn = vi.fn<FetchLike>(async () => {
      throw new TypeError('fetch failed');
    });

    await expect(assertGatewayEdition(fetchFn, URL)).resolves.toBeUndefined();
  });

  it('should leave an answer without an edition to codegen', async () => {
    const fetchFn = vi.fn<FetchLike>(async () => new Response('Bad Gateway', { status: 502 }));

    await expect(assertGatewayEdition(fetchFn, URL)).resolves.toBeUndefined();
  });
});
