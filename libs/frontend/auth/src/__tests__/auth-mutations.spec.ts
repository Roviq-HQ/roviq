import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthMutations } from '../lib/auth-mutations';
import { AuthRequestError } from '../lib/error-utils';

const url = 'http://api.test/api/graphql';

afterEach(() => vi.unstubAllGlobals());

describe('session GraphQL requests', () => {
  it('should send the current refresh token when revoking other sessions', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ data: { revokeAllOtherSessions: true } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await createAuthMutations(url).revokeAllOtherSessions('access', 'refresh');

    expect(result).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer access' },
      body: JSON.stringify({
        query: `mutation RevokeAllOtherSessions($currentRefreshToken: String!) {
          revokeAllOtherSessions(currentRefreshToken: $currentRefreshToken)
        }`,
        variables: { currentRefreshToken: 'refresh' },
      }),
    });
  });

  it('should send the current refresh token so logout ends only this session', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ data: { logout: true } }));
    vi.stubGlobal('fetch', fetchMock);

    await createAuthMutations(url).logout('access', 'refresh');

    expect(fetchMock).toHaveBeenCalledWith(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer access' },
      body: JSON.stringify({
        query:
          'mutation Logout($currentRefreshToken: String!) { logout(currentRefreshToken: $currentRefreshToken) }',
        variables: { currentRefreshToken: 'refresh' },
      }),
    });
  });

  it('should identify the current session without requesting token hashes', async () => {
    const sessions = [{ id: 'current', isCurrent: true, createdAt: '2026-11-16T00:00:00.000Z' }];
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ data: { mySessions: sessions } }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await createAuthMutations(url).mySessions('access', 'refresh')).toEqual(sessions);
    expect(fetchMock).toHaveBeenCalledWith(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer access' },
      body: JSON.stringify({
        query: `query MySessions($currentRefreshToken: String!) {
          mySessions(currentRefreshToken: $currentRefreshToken) {
            id
            ipAddress
            userAgent
            deviceInfo
            lastUsedAt
            createdAt
            isCurrent
          }
        }`,
        variables: { currentRefreshToken: 'refresh' },
      }),
    });
  });
});

describe('account language GraphQL requests', () => {
  it('should fetch the saved language using the current access token', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ data: { myPreferredLocale: 'hi' } }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await createAuthMutations(url).getPreferredLocale('access')).toBe('hi');
    expect(fetchMock).toHaveBeenCalledWith(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer access' },
      body: JSON.stringify({ query: 'query MyPreferredLocale { myPreferredLocale }' }),
    });
  });

  it.each(['en', 'hi', null])('should save %s without accepting a user id', async (locale) => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ data: { updateMyPreferredLocale: locale } }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await createAuthMutations(url).savePreferredLocale(locale, 'access')).toBe(locale);
    expect(fetchMock).toHaveBeenCalledWith(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer access' },
      body: JSON.stringify({
        query:
          'mutation UpdateMyPreferredLocale($input: UpdateLocaleInput!) { updateMyPreferredLocale(input: $input) }',
        variables: { input: { locale } },
      }),
    });
  });
});

describe('passkey sign-in request', () => {
  it.each(['platform', 'reseller', 'institute'] as const)(
    'should name the %s portal so the server signs in to it',
    async (portal) => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ data: { verifyPasskeyAuth: { accessToken: 'at' } } }));
      vi.stubGlobal('fetch', fetchMock);
      const credential = {
        id: 'cred',
        rawId: 'cred',
        type: 'public-key' as const,
        clientExtensionResults: {},
        response: { authenticatorData: 'a', clientDataJSON: 'c', signature: 's' },
      };

      await createAuthMutations(url).verifyPasskeyAuth('challenge-1', credential, portal);

      const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
      expect(body.variables).toEqual({ input: { challengeId: 'challenge-1', credential, portal } });
    },
  );
});

describe('GraphQL error responses', () => {
  it('should reject with the server error code so callers can branch on it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          errors: [
            {
              message: 'Invalid credentials',
              extensions: { code: 'INVALID_CREDENTIALS', statusCode: 401 },
            },
          ],
          data: null,
        }),
      ),
    );

    const failure = await createAuthMutations(url)
      .instituteLogin({ username: 'admin', password: 'wrong' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AuthRequestError);
    expect(failure).toMatchObject({ message: 'Invalid credentials', code: 'INVALID_CREDENTIALS' });
  });

  it('should carry a null code when the server sends none', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(Response.json({ errors: [{ message: 'boom' }] })),
    );

    const failure = await createAuthMutations(url)
      .refresh('refresh-token')
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AuthRequestError);
    expect(failure).toMatchObject({ message: 'boom', code: null });
  });
});
