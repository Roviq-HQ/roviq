/**
 * Passkey sign-in on the admin login page. Runs the real AuthProvider for the platform scope;
 * only the server call and the router are mocked.
 */
import { AuthProvider, AuthRequestError } from '@roviq/auth';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../__test-utils__/render-with-providers';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/admin/login',
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  notFound: vi.fn(),
  RedirectType: { push: 'push', replace: 'replace' },
}));
vi.mock('@web/components/auth/dev-credentials', () => ({ DevCredentials: () => null }));

import AdminLoginPage from '../page';

/** An unsigned token the provider accepts as not expired yet. */
function liveAccessToken(): string {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 300 }));
  return `header.${payload}.signature`;
}

const passkeyLoginMutation = vi.fn();

function renderAdminLogin(locale: 'en' | 'hi' = 'en') {
  const unused = vi.fn().mockRejectedValue(new Error('not used in this test'));
  return renderWithProviders(
    <AuthProvider
      scope="platform"
      getPreferredLocale={vi.fn().mockResolvedValue(null)}
      savePreferredLocaleMutation={vi.fn().mockResolvedValue(null)}
      loginMutation={unused}
      passkeyLoginMutation={passkeyLoginMutation}
      selectInstituteMutation={unused}
      refreshMutation={unused}
      logoutMutation={vi.fn().mockResolvedValue(undefined)}
    >
      <AdminLoginPage />
    </AuthProvider>,
    { locale },
  );
}

describe('Admin login — passkey sign-in', () => {
  beforeEach(() => {
    vi.stubGlobal('PublicKeyCredential', class {});
    window.history.replaceState({}, '', '/en/login');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('opens the dashboard after a platform session is issued', async () => {
    passkeyLoginMutation.mockResolvedValue({
      accessToken: liveAccessToken(),
      refreshToken: 'rt',
      user: { id: 'u1', username: 'admin', email: '', scope: 'platform' },
    });
    renderAdminLogin();

    await userEvent.click(screen.getByRole('button', { name: 'Sign in with passkey' }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'));
  });

  it.each([
    [
      'en',
      'This passkey did not sign you in. It may be saved for another Campilot site, or its account has no access to this portal. Sign in with your Campilot ID and password, then add a passkey on your Account page to use one here next time.',
    ],
    [
      'hi',
      'इस पासकी से साइन इन नहीं हुआ। हो सकता है यह किसी दूसरी Campilot साइट के लिए सेव हो, या इसके अकाउंट को इस पोर्टल का ऐक्सेस न हो। अपने Campilot ID और पासवर्ड से साइन इन करें, फिर अगली बार के लिए अकाउंट पेज पर पासकी जोड़ें।',
    ],
  ] as const)('explains a passkey this portal does not accept (%s)', async (locale, copy) => {
    passkeyLoginMutation.mockRejectedValue(
      new AuthRequestError('Invalid credentials', 'PASSKEY_AUTHENTICATION_FAILED'),
    );
    renderAdminLogin(locale);

    await userEvent.click(screen.getByRole('button', { name: /passkey|पासकी/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(copy);
    expect(replace).not.toHaveBeenCalled();
  });
});
