'use client';

import * as React from 'react';
import { useAuth } from './auth-context';

interface ProtectedRouteProps {
  loginPath?: string;
  /** Where an account that must change its password is sent; every other page is withheld. */
  changePasswordPath?: string;
  children: React.ReactNode;
}

export function ProtectedRoute({
  loginPath = '/login',
  changePasswordPath = '/change-password',
  children,
}: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, mustChangePassword } = useAuth();

  React.useEffect(() => {
    if (isLoading) return;

    // A person still choosing an institute is not signed in yet: the choice is made on the login page.
    if (!isAuthenticated) {
      const returnUrl = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `${loginPath}?returnUrl=${returnUrl}`;
      return;
    }

    if (mustChangePassword) {
      window.location.href = changePasswordPath;
    }
  }, [isAuthenticated, isLoading, mustChangePassword, loginPath, changePasswordPath]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="border-primary h-8 w-8 animate-spin rounded-full border-4 border-t-transparent" />
      </div>
    );
  }

  // Nothing under the route renders, so no page query fires for these sessions.
  if (!isAuthenticated || mustChangePassword) {
    return null;
  }

  return <>{children}</>;
}
