'use client';

import { LoginForm } from '@roviq/auth';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@roviq/ui';
import { useAuthErrorLabels } from '@web/hooks/use-auth-error-labels';
import { useLiveSession } from '@web/hooks/use-live-session';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as React from 'react';

const { auth } = testIds;

// The branch is fixed at build time, so a production bundle holds no seeded password.
const DevCredentials =
  process.env.NODE_ENV === 'production'
    ? null
    : dynamic(() => import('@web/components/auth/dev-credentials').then((m) => m.DevCredentials));

export default function AdminLoginPage() {
  const t = useTranslations('auth');
  const errorLabels = useAuthErrorLabels();
  const liveSession = useLiveSession();
  const router = useRouter();

  React.useEffect(() => {
    if (liveSession) {
      router.replace('/dashboard');
    }
  }, [liveSession, router]);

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
        <Card data-testid={auth.loginCard}>
          <CardHeader>
            <CardTitle className="text-2xl" data-testid={auth.loginTitle}>
              {t('platformLogin')}
            </CardTitle>
            <CardDescription data-testid={auth.loginDescription}>
              {t('platformLoginDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <LoginForm
              scope="platform"
              labels={labels}
              onSuccess={() => router.replace('/dashboard')}
            />
          </CardContent>
        </Card>
        {DevCredentials && <DevCredentials account="ADMIN" role={t('platformAdmin')} />}
      </div>
    </div>
  );
}

import { testIds } from '@roviq/ui/testing/testid-registry';
