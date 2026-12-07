import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth-context';
import { ReAuthForm } from '../reauth-form';
import { createScopedTokenStorage } from '../token-storage';
import type { LoginResult } from '../types';

const SELECTION: LoginResult = {
  requiresInstituteSelection: true,
  selectionToken: 'sel-token',
  memberships: [
    {
      membershipId: 'm1',
      tenantId: 't1',
      roleId: 'r1',
      instituteName: { en: 'Sunrise Academy' },
      instituteSlug: 'sunrise',
      roleName: { en: 'institute_admin' },
    },
    {
      membershipId: 'm2',
      tenantId: 't2',
      roleId: 'r2',
      instituteName: { en: 'City College' },
      instituteSlug: 'city',
      roleName: { en: 'teacher' },
    },
  ],
};

function liveAccessToken(): string {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }));
  return `header.${payload}.signature`;
}

describe('ReAuthForm — choosing an institute after signing back in', () => {
  afterEach(() => {
    cleanup();
    createScopedTokenStorage('institute').clear();
  });

  it('lists the institutes with their roles and signs into the chosen one', async () => {
    const selectInstituteMutation = vi.fn().mockResolvedValue({
      accessToken: liveAccessToken(),
      refreshToken: 'rt',
      user: { id: 'u1', username: 'admin', email: '', scope: 'institute', tenantId: 't2' },
    });
    const onSuccess = vi.fn();
    const unused = vi.fn().mockRejectedValue(new Error('not used in this test'));
    render(
      <NextIntlClientProvider locale="en" messages={{}}>
        <AuthProvider
          scope="institute"
          getPreferredLocale={vi.fn().mockResolvedValue(null)}
          savePreferredLocaleMutation={vi.fn().mockResolvedValue(null)}
          loginMutation={vi.fn().mockResolvedValue(SELECTION)}
          selectInstituteMutation={selectInstituteMutation}
          refreshMutation={unused}
          logoutMutation={vi.fn().mockResolvedValue(undefined)}
        >
          <ReAuthForm
            username="admin"
            onSuccess={onSuccess}
            labels={{ roleName: (name) => `role:${name.en}` }}
          />
        </AuthProvider>
      </NextIntlClientProvider>,
    );
    const user = userEvent.setup();

    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    const second = await screen.findByTestId(testIds.instituteChoice.option('m2'));
    expect(screen.getByTestId(testIds.instituteChoice.option('m1'))).toHaveTextContent(
      'Role: role:institute_admin',
    );
    expect(second).toHaveTextContent('City College');

    await user.click(second);

    expect(selectInstituteMutation).toHaveBeenCalledWith('sel-token', 'm2');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  });
});
