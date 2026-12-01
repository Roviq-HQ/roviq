import { useFormatDate, useFormatNumber, useI18nField } from '@roviq/i18n';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocaleMessages } from '../../i18n/messages';
import { switchLocale } from '../../i18n/switch-locale';
import { LocaleProvider } from '../locale-provider';

// Next.js tells `usePathname` about `history.replaceState`; this does the same.
const route = vi.hoisted(() => ({ listeners: new Set<() => void>() }));
vi.mock('next/navigation', async (importOriginal) => {
  const { useSyncExternalStore } = await import('react');
  return {
    ...(await importOriginal<typeof import('next/navigation')>()),
    usePathname: () =>
      useSyncExternalStore(
        (listener) => {
          route.listeners.add(listener);
          return () => route.listeners.delete(listener);
        },
        () => window.location.pathname,
      ),
  };
});

const replaceState = window.history.replaceState.bind(window.history);
const mounted = vi.fn();

function Page() {
  const t = useTranslations('account.language');
  const { format } = useFormatDate();
  const numbers = useFormatNumber();
  const resolveI18n = useI18nField();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    mounted();
  }, []);
  return (
    <>
      <h1>{t('title')}</h1>
      <p>{format(new Date(2026, 0, 15), 'd MMMM yyyy')}</p>
      <p>{numbers.percent(0.5)}</p>
      <p>{resolveI18n({ en: 'Anjali', hi: 'अंजलि' })}</p>
      <input aria-label="name" />
      <button type="button" onClick={() => setOpen(true)}>
        open
      </button>
      {open && <div role="dialog">{t('label')}</div>}
    </>
  );
}

function renderPage(locale: 'en' | 'hi') {
  replaceState(null, '', `/${locale}/people/students/new?step=2`);
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={getLocaleMessages(locale)}
      timeZone="Asia/Kolkata"
    >
      <LocaleProvider>
        <Page />
      </LocaleProvider>
    </NextIntlClientProvider>,
  );
}

describe('LocaleProvider', () => {
  beforeEach(() => {
    mounted.mockClear();
    window.history.replaceState = (...args) => {
      replaceState(...args);
      for (const listener of route.listeners) listener();
    };
  });

  it('should change texts, dates and names in place and keep what is typed and open', async () => {
    renderPage('en');
    expect(screen.getByRole('heading')).toHaveTextContent('Language');
    await userEvent.type(screen.getByLabelText('name'), 'Kiran');
    await userEvent.click(screen.getByRole('button'));

    await act(async () => {
      await switchLocale('hi');
    });

    expect(screen.getByRole('heading')).toHaveTextContent('भाषा');
    expect(screen.getByText('15 जनवरी 2026')).toBeInTheDocument();
    expect(screen.getByText('अंजलि')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('पसंदीदा भाषा');
    expect(screen.getByLabelText('name')).toHaveValue('Kiran');
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(document.documentElement.lang).toBe('hi');
    expect(`${location.pathname}${location.search}`).toBe('/hi/people/students/new?step=2');
  });

  it('should go back to the language the server rendered', async () => {
    renderPage('hi');

    await act(async () => {
      await switchLocale('en');
    });
    expect(screen.getByRole('heading')).toHaveTextContent('Language');
    await act(async () => {
      await switchLocale('hi');
    });

    expect(screen.getByRole('heading')).toHaveTextContent('भाषा');
    expect(document.documentElement.lang).toBe('hi');
    expect(mounted).toHaveBeenCalledTimes(1);
  });

  it('should follow the URL when it changes without the switch, as on Back', async () => {
    renderPage('en');

    act(() => window.history.replaceState(null, '', '/hi/people'));

    await waitFor(() => expect(screen.getByRole('heading')).toHaveTextContent('भाषा'));
  });

  it('should keep the server language on a path that names none', () => {
    replaceState(null, '', '/en/x');
    renderPage('en');

    act(() => window.history.replaceState(null, '', '/people'));

    expect(screen.getByRole('heading')).toHaveTextContent('Language');
  });
});
