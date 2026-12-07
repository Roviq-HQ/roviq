'use client';

import { LoginForm, sanitizeReturnUrl } from '@roviq/auth';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@roviq/ui';
import { InstituteChoiceDialog } from '@web/components/auth/institute-choice-dialog';
import { useAuthErrorLabels } from '@web/hooks/use-auth-error-labels';
import { useLiveSession } from '@web/hooks/use-live-session';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as React from 'react';

const { auth, instituteChoice } = testIds;

// The branch is fixed at build time, so a production bundle holds no seeded password.
const DevQuickLogin =
  process.env.NODE_ENV === 'production'
    ? null
    : dynamic(() => import('@web/components/auth/dev-quick-login').then((m) => m.DevQuickLogin));

export default function LoginPage() {
  const t = useTranslations('auth');
  const tChoice = useTranslations('selectInstitute');
  const errorLabels = useAuthErrorLabels();
  const liveSession = useLiveSession();
  const router = useRouter();
  const [choiceExpired, setChoiceExpired] = React.useState(false);

  React.useEffect(() => {
    if (liveSession) {
      const returnUrl = sanitizeReturnUrl(
        new URLSearchParams(window.location.search).get('returnUrl'),
      );
      router.replace(returnUrl ?? '/dashboard');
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
              {t('welcomeBack')}
            </CardTitle>
            <CardDescription data-testid={auth.loginDescription}>
              {t('loginDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {choiceExpired && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
                data-testid={instituteChoice.expired}
              >
                {tChoice('expired')}
              </div>
            )}
            <LoginForm
              scope="institute"
              labels={labels}
              onSuccess={() => setChoiceExpired(false)}
              onError={() => setChoiceExpired(false)}
            />
          </CardContent>
        </Card>
        {DevQuickLogin && <DevQuickLogin />}
      </div>
      <InstituteChoiceDialog onExpired={() => setChoiceExpired(true)} />
    </div>
  );
}

import { testIds } from '@roviq/ui/testing/testid-registry';
