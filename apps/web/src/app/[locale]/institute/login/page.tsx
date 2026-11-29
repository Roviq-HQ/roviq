'use client';

import { LoginForm, sanitizeReturnUrl, useAuth } from '@roviq/auth';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@roviq/ui';
import { useAuthErrorLabels } from '@web/hooks/use-auth-error-labels';
import { useLiveSession } from '@web/hooks/use-live-session';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as React from 'react';

const { auth } = testIds;

// The branch is fixed at build time, so a production bundle holds no seeded password.
const DevQuickLogin =
  process.env.NODE_ENV === 'production'
    ? null
    : dynamic(() => import('@web/components/auth/dev-quick-login').then((m) => m.DevQuickLogin));

export default function LoginPage() {
  const t = useTranslations('auth');
  const errorLabels = useAuthErrorLabels();
  const { needsInstituteSelection } = useAuth();
  const liveSession = useLiveSession();
  const router = useRouter();

  React.useEffect(() => {
    const returnUrl = sanitizeReturnUrl(
      new URLSearchParams(window.location.search).get('returnUrl'),
    );
    if (needsInstituteSelection) {
      // Carry the post-login target through institute selection so the user lands
      // on the page they originally requested, not a hardcoded dashboard.
      router.replace(
        returnUrl
          ? `/select-institute?returnUrl=${encodeURIComponent(returnUrl)}`
          : '/select-institute',
      );
      return;
    }
    if (liveSession) {
      router.replace(returnUrl ?? '/dashboard');
    }
  }, [liveSession, needsInstituteSelection, router]);

  const labels = {
    username: t('username'),
    password: t('password'),
    enterUsername: t('enterUsername'),
    enterPassword: t('enterPassword'),
    signIn: t('signIn'),
    signingIn: t('signingIn'),
    signInWithPasskey: t('signInWithPasskey'),
    or: t('or'),
    usernameRequired: t('usernameRequired'),
    passwordRequired: t('passwordRequired'),
    loginFailed: t('loginFailed'),
    errors: errorLabels,
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-8">
      <div className="w-full max-w-md space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl" data-testid={auth.loginTitle}>
              {t('welcomeBack')}
            </CardTitle>
            <CardDescription data-testid={auth.loginDescription}>
              {t('loginDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {/* Post-login navigation (incl. multi-institute selection + returnUrl) is
                handled by the effect above, which reacts to the auth state reliably. */}
            <LoginForm scope="institute" labels={labels} />
          </CardContent>
        </Card>
        {DevQuickLogin && <DevQuickLogin />}
      </div>
    </div>
  );
}

import { testIds } from '@roviq/ui/testing/testid-registry';
