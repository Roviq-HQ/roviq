'use client';

import { resolveAuthErrorMessage, useAuth } from '@roviq/auth';
import SEED_CREDENTIALS from '@roviq/database/seed-credentials';
import { Button } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useAuthErrorLabels } from '@web/hooks/use-auth-error-labels';
import { LogIn } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { toast } from 'sonner';
import { DevCard } from './dev-card';

const { auth } = testIds;

/** One-click sign-in for the seeded accounts. Load it only outside production: it holds passwords. */
export function DevQuickLogin() {
  const t = useTranslations('auth');
  const errorLabels = useAuthErrorLabels();
  const { login } = useAuth();
  const [busy, setBusy] = React.useState<string | null>(null);

  const accounts = [
    { role: t('devRoleAdmin'), hint: t('devHintPicker'), ...SEED_CREDENTIALS.ADMIN },
    { role: t('devRoleTeacher'), hint: t('devHintDirect'), ...SEED_CREDENTIALS.TEACHER },
    { role: t('devRoleStudent'), hint: t('devHintDirect'), ...SEED_CREDENTIALS.STUDENT },
  ];

  const quickLogin = async ({ username, password }: { username: string; password: string }) => {
    setBusy(username);
    try {
      await login({ username, password });
    } catch (err) {
      toast.error(resolveAuthErrorMessage(err, { ...errorLabels, generic: t('loginFailed') }));
    } finally {
      // A closed institute dialog leaves the page here, so the buttons must work again.
      setBusy(null);
    }
  };

  return (
    <DevCard>
      <div className="space-y-1.5">
        {accounts.map((account) => (
          <Button
            key={account.username}
            type="button"
            variant="secondary"
            disabled={busy !== null}
            onClick={() => void quickLogin(account)}
            className="flex h-auto w-full items-center justify-between gap-3 border px-3 py-2 text-start hover:bg-accent hover:text-accent-foreground"
            data-testid={auth.devQuickLogin(account.username)}
          >
            <span className="flex flex-col items-start">
              <span className="text-sm font-semibold">{account.role}</span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {account.username} / {account.password}
              </span>
            </span>
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <span className={busy === account.username ? '' : 'hidden sm:inline'}>
                {busy === account.username ? t('signingIn') : account.hint}
              </span>
              <LogIn className="size-4 shrink-0" aria-hidden />
            </span>
          </Button>
        ))}
      </div>
    </DevCard>
  );
}
