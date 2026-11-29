'use client';

import { LoginForm } from '@roviq/auth';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@roviq/ui';
import { useAuthErrorLabels } from '@web/hooks/use-auth-error-labels';
import { useLiveSession } from '@web/hooks/use-live-session';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';

const { auth } = testIds;

// The branch is fixed at build time, so a production bundle holds no seeded password.
const DevCredentials =
  process.env.NODE_ENV === 'production'
    ? null
    : dynamic(() => import('@web/components/auth/dev-credentials').then((m) => m.DevCredentials));

export default function ResellerLoginPage() {
  const t = useTranslations('auth');
  const errorLabels = useAuthErrorLabels();
  const liveSession = useLiveSession();
  const router = useRouter();

  useEffect(() => {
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
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl" data-testid={auth.loginTitle}>
              {t('resellerLogin')}
            </CardTitle>
            <CardDescription data-testid={auth.loginDescription}>
              {t('resellerLoginDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <LoginForm
              scope="reseller"
              labels={labels}
              onSuccess={() => router.replace('/dashboard')}
            />
          </CardContent>
        </Card>
        {DevCredentials && <DevCredentials account="RESELLER" role={t('resellerLogin')} />}
      </div>
    </div>
  );
}

import { testIds } from '@roviq/ui/testing/testid-registry';
