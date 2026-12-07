import '@testing-library/jest-dom/vitest';
import { createMock } from '@roviq/testing';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../auth-context';
import { ProtectedRoute } from '../protected-route';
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

let auth: ReturnType<typeof useAuth> | null = null;
function CaptureAuth() {
  auth = useAuth();
  return null;
}

describe('ProtectedRoute — a person still choosing an institute', () => {
  let location: Location;

  beforeEach(() => {
    location = createMock<Location>({
      pathname: '/people/students',
      search: '?page=2',
      href: '/people/students?page=2',
    });
    vi.spyOn(window, 'location', 'get').mockReturnValue(location);
  });

  afterEach(() => {
    cleanup();
    auth = null;
    createScopedTokenStorage('institute').clear();
    vi.restoreAllMocks();
  });

  it('is sent to the login page with the page asked for, and sees nothing of it', async () => {
    const unused = vi.fn().mockRejectedValue(new Error('not used in this test'));
    render(
      <AuthProvider
        scope="institute"
        getPreferredLocale={vi.fn().mockResolvedValue(null)}
        savePreferredLocaleMutation={vi.fn().mockResolvedValue(null)}
        loginMutation={vi.fn().mockResolvedValue(SELECTION)}
        selectInstituteMutation={unused}
        refreshMutation={unused}
        logoutMutation={vi.fn().mockResolvedValue(undefined)}
      >
        <CaptureAuth />
        <ProtectedRoute>
          <p>students</p>
        </ProtectedRoute>
      </AuthProvider>,
    );

    await waitFor(() => expect(auth?.isLoading).toBe(false));
    await act(async () => {
      await auth?.login({ username: 'multi', password: 'pw' });
    });

    expect(auth?.needsInstituteSelection).toBe(true);
    expect(location.href).toBe('/login?returnUrl=%2Fpeople%2Fstudents%3Fpage%3D2');
    expect(screen.queryByText('students')).not.toBeInTheDocument();
  });
});
