import { useAuth } from '@roviq/auth';
import { createMock } from '@roviq/testing';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadMessages } from '@web/i18n/client-messages';
import { NextIntlClientProvider } from 'next-intl';
import { toast } from 'sonner';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import account from '../../../../messages/en/account.json';
import accountHi from '../../../../messages/hi/account.json';
import { LanguagePreference } from '../language-preference';

vi.mock('@roviq/auth', () => ({ useAuth: vi.fn() }));
vi.mock('@web/i18n/client-messages', { spy: true });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function setup(overrides: Partial<ReturnType<typeof useAuth>> = {}) {
  const auth = createMock<ReturnType<typeof useAuth>>({
    user: { id: 'user-1', username: 'test', email: 'test@example.com', scope: 'platform' },
    preferredLocale: 'en',
    isLocaleLoading: false,
    localePreferenceError: false,
    isImpersonated: false,
    savePreferredLocale: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  });
  vi.mocked(useAuth).mockReturnValue(auth);
  render(
    <NextIntlClientProvider locale="en" messages={{ account }}>
      <LanguagePreference />
    </NextIntlClientProvider>,
  );
  return auth;
}

// Every text of both languages: on a busy machine longer than the second a test waits.
beforeAll(async () => {
  await loadMessages('hi');
});

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/en/account?tab=profile#language');
});

describe('LanguagePreference', () => {
  it('should save Hindi and then switch the page in place, saying so in Hindi', async () => {
    const auth = setup();
    const user = userEvent.setup();
    await user.click(screen.getByTestId(testIds.accountLocale.select));
    await user.click(screen.getByTestId(testIds.accountLocale.option('hi')));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(accountHi.language.saved));
    expect(auth.savePreferredLocale).toHaveBeenCalledWith('hi');
    expect(`${location.pathname}${location.search}${location.hash}`).toBe(
      '/hi/account?tab=profile#language',
    );
  });

  it('should keep the route and saved value when a save fails', async () => {
    setup({ savePreferredLocale: vi.fn().mockRejectedValue(new Error('offline')) });
    const user = userEvent.setup();
    await user.click(screen.getByTestId(testIds.accountLocale.select));
    await user.click(screen.getByTestId(testIds.accountLocale.option('hi')));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(account.language.saveFailed));
    expect(location.pathname).toBe('/en/account');
    expect(screen.getByTestId(testIds.accountLocale.select)).toHaveTextContent('English');
  });

  it('should say that the page did not switch when the texts cannot be loaded', async () => {
    vi.mocked(loadMessages).mockRejectedValueOnce(new Error('offline'));
    setup();
    const user = userEvent.setup();
    await user.click(screen.getByTestId(testIds.accountLocale.select));
    await user.click(screen.getByTestId(testIds.accountLocale.option('hi')));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(account.language.switchFailed));
    expect(location.pathname).toBe('/en/account');
  });

  it('should expose a retry when loading fails', async () => {
    const auth = setup({ localePreferenceError: true });
    expect(screen.getByTestId(testIds.accountLocale.select)).toBeDisabled();
    await userEvent.click(screen.getByTestId(testIds.accountLocale.retry));
    expect(auth.reloadPreferredLocale).toHaveBeenCalledTimes(1);
  });

  it('should forbid editing an impersonated account', () => {
    setup({ isImpersonated: true });
    expect(screen.getByTestId(testIds.accountLocale.select)).toBeDisabled();
    expect(screen.getByText(account.language.impersonating)).toBeInTheDocument();
  });
});
