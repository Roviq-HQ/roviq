/**
 * A person with several institutes signs in on the institute login page and chooses one in a
 * dialog there. Runs the real AuthProvider; only the server calls and the router are mocked.
 */
import { AuthProvider, AuthRequestError, type LoginResult } from '@roviq/auth';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../__test-utils__/render-with-providers';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/institute/login',
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  notFound: vi.fn(),
  RedirectType: { push: 'push', replace: 'replace' },
}));
vi.mock('@web/components/auth/dev-quick-login', () => ({ DevQuickLogin: () => null }));

import LoginPage from '../page';

const { instituteChoice, authLogin } = testIds;

const SELECTION: LoginResult = {
  requiresInstituteSelection: true,
  selectionToken: 'sel-token',
  memberships: [
    {
      membershipId: 'm1',
      tenantId: 't1',
      roleId: 'r1',
      instituteName: { en: 'Saraswati Vidya Mandir' },
      instituteSlug: 'saraswati',
      roleName: { en: 'institute_admin' },
    },
    {
      membershipId: 'm2',
      tenantId: 't2',
      roleId: 'r2',
      instituteName: { en: 'Rajasthan Public School' },
      instituteSlug: 'rajasthan',
      roleName: { en: 'Head of Sports' },
    },
  ],
};

/** An unsigned token the provider accepts as not expired yet. */
function liveAccessToken(): string {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }));
  return `header.${payload}.signature`;
}

const selectInstituteMutation = vi.fn();
const loginMutation = vi.fn();

function renderLoginPage() {
  const unused = vi.fn().mockRejectedValue(new Error('not used in this test'));
  return renderWithProviders(
    <AuthProvider
      scope="institute"
      getPreferredLocale={vi.fn().mockResolvedValue(null)}
      savePreferredLocaleMutation={vi.fn().mockResolvedValue(null)}
      loginMutation={loginMutation}
      selectInstituteMutation={selectInstituteMutation}
      refreshMutation={unused}
      logoutMutation={vi.fn().mockResolvedValue(undefined)}
    >
      <LoginPage />
    </AuthProvider>,
  );
}

function setUrl(search: string) {
  window.history.replaceState({}, '', `/en/login${search}`);
}

async function signInAndOpenChoice() {
  const user = userEvent.setup();
  await user.type(screen.getByTestId(authLogin.username), 'admin');
  await user.type(screen.getByTestId(authLogin.password), 'pw');
  await user.click(screen.getByTestId(authLogin.submit));
  const dialog = await screen.findByTestId(instituteChoice.dialog);
  return { user, dialog };
}

describe('Institute login — choosing an institute in a dialog', () => {
  beforeEach(() => {
    loginMutation.mockResolvedValue(SELECTION);
    selectInstituteMutation.mockResolvedValue({
      accessToken: liveAccessToken(),
      refreshToken: 'rt',
      user: { id: 'u1', username: 'admin', email: '', scope: 'institute', tenantId: 't1' },
    });
    setUrl('');
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it('lists every institute with the role the person holds there', async () => {
    renderLoginPage();
    const { dialog } = await signInAndOpenChoice();

    const first = within(dialog).getByTestId(instituteChoice.option('m1'));
    const second = within(dialog).getByTestId(instituteChoice.option('m2'));
    expect(first).toHaveTextContent('Saraswati Vidya Mandir');
    expect(first).toHaveTextContent('Role: Institute admin');
    expect(second).toHaveTextContent('Rajasthan Public School');
    expect(second).toHaveTextContent('Role: Head of Sports');
  });

  it('opens the page asked for before sign-in once an institute is chosen', async () => {
    setUrl('?returnUrl=%2Fen%2Finstitute%2Fpeople%2Fstudents%2F123');
    renderLoginPage();
    const { user, dialog } = await signInAndOpenChoice();

    await user.click(within(dialog).getByTestId(instituteChoice.option('m2')));

    expect(selectInstituteMutation).toHaveBeenCalledWith('sel-token', 'm2');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/en/institute/people/students/123'));
    expect(replace).not.toHaveBeenCalledWith('/dashboard');
  });

  it('opens the dashboard when no page was asked for', async () => {
    renderLoginPage();
    const { user, dialog } = await signInAndOpenChoice();

    await user.click(within(dialog).getByTestId(instituteChoice.option('m1')));

    expect(selectInstituteMutation).toHaveBeenCalledWith('sel-token', 'm1');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'));
  });

  it('ignores a returnUrl that leads to another site', async () => {
    setUrl('?returnUrl=%2F%2Fevil.example%2Fphish');
    renderLoginPage();
    const { user, dialog } = await signInAndOpenChoice();

    await user.click(within(dialog).getByTestId(instituteChoice.option('m1')));

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'));
    expect(replace).not.toHaveBeenCalledWith('//evil.example/phish');
  });

  it('explains a refused choice in the dialog and keeps the list usable', async () => {
    selectInstituteMutation.mockRejectedValueOnce(
      new AuthRequestError('No active membership found', 'NO_ACTIVE_MEMBERSHIP'),
    );
    renderLoginPage();
    const { user, dialog } = await signInAndOpenChoice();

    await user.click(within(dialog).getByTestId(instituteChoice.option('m1')));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'You no longer have access to this institute.',
    );
    expect(replace).not.toHaveBeenCalled();
    const other = within(dialog).getByTestId(instituteChoice.option('m2'));
    expect(other).toBeEnabled();

    await user.click(other);
    expect(selectInstituteMutation).toHaveBeenLastCalledWith('sel-token', 'm2');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'));
  });

  it('drops the sign-in and keeps the typed username when the dialog is closed', async () => {
    renderLoginPage();
    const { user, dialog } = await signInAndOpenChoice();

    await user.click(within(dialog).getByTestId(instituteChoice.backBtn));

    await waitFor(() =>
      expect(screen.queryByTestId(instituteChoice.dialog)).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId(authLogin.username)).toHaveValue('admin');
    expect(localStorage.getItem('roviq-institute-memberships')).toBeNull();

    // The pending selection is gone: signing in again asks the server afresh.
    await user.click(screen.getByTestId(authLogin.submit));
    await screen.findByTestId(instituteChoice.dialog);
    expect(loginMutation).toHaveBeenCalledTimes(2);
  });

  it('says on the form that the sign-in ended when the choice came too late', async () => {
    selectInstituteMutation.mockRejectedValueOnce(
      new AuthRequestError('Invalid or expired selection token', 'SESSION_EXPIRED'),
    );
    renderLoginPage();
    const { user, dialog } = await signInAndOpenChoice();

    await user.click(within(dialog).getByTestId(instituteChoice.option('m1')));

    expect(await screen.findByTestId(instituteChoice.expired)).toHaveTextContent(
      'You took too long to choose an institute',
    );
    expect(screen.queryByTestId(instituteChoice.dialog)).not.toBeInTheDocument();
    expect(screen.getByTestId(authLogin.username)).toHaveValue('admin');
    expect(replace).not.toHaveBeenCalled();
  });
});
