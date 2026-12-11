import { useAuth } from '@roviq/auth';
import { createMock } from '@roviq/testing';
import { renderHook } from '@testing-library/react';
import { loadMessages } from '@web/i18n/client-messages';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en/account.json';
import hi from '../../../messages/hi/account.json';
import { useLocaleChange } from '../use-locale-change';

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => navigation,
}));
vi.mock('@roviq/auth', () => ({ useAuth: vi.fn() }));
vi.mock('@web/i18n/client-messages', { spy: true });
vi.mock('next-intl', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next-intl')>()),
  useTranslations: () => (key: keyof typeof en.language) => en.language[key],
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

function setup(overrides: Partial<ReturnType<typeof useAuth>> = {}) {
  const save = vi.fn().mockResolvedValue(undefined);
  vi.mocked(useAuth).mockReturnValue(
    createMock<ReturnType<typeof useAuth>>({
      user: { id: 'user-1', username: 'test', email: 'test@example.com', scope: 'institute' },
      isImpersonated: false,
      savePreferredLocale: save,
      ...overrides,
    }),
  );
  return { save, ...renderHook(() => useLocaleChange()) };
}

const url = () => `${location.pathname}${location.search}${location.hash}`;

describe('useLocaleChange', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/en/people/students?tab=a#b');
    // biome-ignore lint/suspicious/noDocumentCookie: the code under test writes it this way
    document.cookie = 'NEXT_LOCALE=en; path=/';
  });

  it('should switch the URL in place, remember the choice and save it, without a navigation', async () => {
    const { save, result } = setup();
    const entries = window.history.length;

    await result.current('hi');

    expect(url()).toBe('/hi/people/students?tab=a#b');
    expect(window.history.length).toBe(entries);
    expect(document.cookie).toContain('NEXT_LOCALE=hi');
    expect(save).toHaveBeenCalledWith('hi');
    expect(toast.error).not.toHaveBeenCalled();
    for (const navigate of Object.values(navigation)) expect(navigate).not.toHaveBeenCalled();
  });

  it.each([
    ['impersonating', { isImpersonated: true }],
    ['signed out', { user: null }],
  ])('should switch without saving while %s', async (_state, overrides) => {
    const { save, result } = setup(overrides);

    await result.current('hi');

    expect(save).not.toHaveBeenCalled();
    expect(url()).toBe('/hi/people/students?tab=a#b');
  });

  it('should keep the new language and say so in it when saving fails', async () => {
    const { result } = setup({ savePreferredLocale: vi.fn().mockRejectedValue(new Error('x')) });

    await result.current('hi');

    expect(url()).toBe('/hi/people/students?tab=a#b');
    expect(toast.error).toHaveBeenCalledWith(hi.language.switchedNotSaved);
  });

  it('should change and save nothing when the texts cannot be loaded', async () => {
    vi.mocked(loadMessages).mockRejectedValueOnce(new Error('offline'));
    const { save, result } = setup();

    await result.current('hi');

    expect(url()).toBe('/en/people/students?tab=a#b');
    expect(document.cookie).toContain('NEXT_LOCALE=en');
    expect(save).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(en.language.switchFailed);
  });

  it('should end in the language picked last when the first one loads slower', async () => {
    const { result } = setup();
    const slow = Promise.withResolvers<Record<string, unknown>>();
    vi.mocked(loadMessages).mockReturnValueOnce(slow.promise);

    const first = result.current('hi');
    await result.current('en');
    slow.resolve({ account: hi });
    await first;

    expect(url()).toBe('/en/people/students?tab=a#b');
  });

  it('should not report a save that a later pick replaced', async () => {
    const { save, result } = setup();
    const replaced = Promise.withResolvers<void>();
    save.mockReturnValueOnce(replaced.promise);

    const first = result.current('hi');
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith('hi'));
    await result.current('en');
    replaced.reject(new Error('replaced'));
    await first;

    expect(toast.error).not.toHaveBeenCalled();
  });

  it('should ignore a language Campilot does not have', async () => {
    const { save, result } = setup();

    await result.current('fr');

    expect(url()).toBe('/en/people/students?tab=a#b');
    expect(save).not.toHaveBeenCalled();
  });
});
