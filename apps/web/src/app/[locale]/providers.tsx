'use client';

import type { AuthScope, LoginInput, LoginResult } from '@roviq/auth';
import {
  AuthProvider,
  createAuthMutations,
  createScopedTokenStorage,
  isRefreshRefused,
  useAuth,
} from '@roviq/auth';
import { GraphQLProvider } from '@roviq/graphql';
import { ThemeProvider } from '@roviq/ui/components/theme-provider';
import { Toaster } from '@roviq/ui/components/ui/sonner';
import { TooltipProvider } from '@roviq/ui/components/ui/tooltip';
import { AccountLocaleSync } from '@web/components/account-locale-sync';
import { RefetchAfterReLogin } from '@web/components/auth/refetch-after-re-login';
import { useAuthErrorLabels } from '@web/hooks/use-auth-error-labels';
import { useRoleName } from '@web/hooks/use-role-name';
import { useTranslations } from 'next-intl';
import { NuqsAdapter } from 'nuqs/adapters/next/app';
import * as React from 'react';
import { toast } from 'sonner';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3005';
const GRAPHQL_HTTP = `${API_URL}/api/graphql`;
const GRAPHQL_WS = GRAPHQL_HTTP.replace(/^http/, 'ws');

const authMutations = createAuthMutations(GRAPHQL_HTTP);

/** Returns the correct login mutation based on scope */
function getScopedLoginMutation(scope: AuthScope): (input: LoginInput) => Promise<LoginResult> {
  switch (scope) {
    case 'platform':
      return authMutations.adminLogin;
    case 'reseller':
      return authMutations.resellerLogin;
    case 'institute':
      return authMutations.instituteLogin;
  }
}

/** Signs in with a passkey to the portal of this host. */
async function passkeyLogin(portal: AuthScope): Promise<LoginResult> {
  const { optionsJSON, challengeId } = await authMutations.generatePasskeyAuthOptions();
  const { startAuthentication } = await import('@simplewebauthn/browser');
  const credential = await startAuthentication({
    optionsJSON,
  });
  return authMutations.verifyPasskeyAuth(challengeId, credential, portal);
}

/** Bridge component that connects GraphQLProvider to AuthProvider's impersonation state */
function GraphQLBridge({
  scopedStorage,
  children,
}: {
  scopedStorage: ReturnType<typeof createScopedTokenStorage>;
  children: React.ReactNode;
}) {
  const { notifyImpersonationEnded, refreshSession, markPasswordChangeRequired } = useAuth();
  const t = useTranslations('auth');
  const tError = useTranslations('error');

  const handleImpersonationEnded = React.useCallback(() => {
    notifyImpersonationEnded();
  }, [notifyImpersonationEnded]);

  // null means the server refused the session; a refresh that could not be made rejects, so the
  // caller tries again instead of treating a network blip as a sign-out.
  const handleTokenRefresh = React.useCallback(async () => {
    try {
      await refreshSession();
      return scopedStorage.getAccessToken();
    } catch (err) {
      if (isRefreshRefused(err)) return null;
      throw err;
    }
  }, [refreshSession, scopedStorage]);

  return (
    <GraphQLProvider
      httpUrl={GRAPHQL_HTTP}
      wsUrl={GRAPHQL_WS}
      apiUrl={API_URL}
      getAccessToken={() => {
        if (typeof window !== 'undefined') {
          const impToken = sessionStorage.getItem('roviq-impersonation-token');
          if (impToken) return impToken;
        }
        return scopedStorage.getAccessToken();
      }}
      onAuthError={() => {
        // Handled by AuthProvider's session expired dialog
      }}
      onTokenRefresh={handleTokenRefresh}
      onImpersonationEnded={handleImpersonationEnded}
      onPasswordChangeRequired={markPasswordChangeRequired}
      networkErrorLabels={{ title: tError('networkTitle'), description: tError('network') }}
      // One id, so a page that fires several refused writes shows one message.
      onImpersonationReadOnly={() =>
        toast.error(t('impersonationViewOnlyRefused'), { id: 'impersonation-view-only' })
      }
    >
      {children}
    </GraphQLProvider>
  );
}

interface ProvidersProps {
  scope?: AuthScope;
  /** The page's content security policy nonce, for the theme's inline script. */
  nonce?: string;
  children: React.ReactNode;
}

export function Providers({ scope = 'institute', nonce, children }: ProvidersProps) {
  const t = useTranslations('auth');
  const tChoice = useTranslations('selectInstitute');
  const roleName = useRoleName();
  const errorLabels = useAuthErrorLabels();
  const scopedStorage = React.useMemo(() => createScopedTokenStorage(scope), [scope]);

  const sessionExpiredLabels = React.useMemo(
    () => ({
      title: t('sessionExpired'),
      description: t('sessionExpiredDescription'),
      formLabels: {
        password: t('password'),
        enterPassword: t('enterPassword'),
        signIn: t('signIn'),
        signingIn: t('signingIn'),
        signInWithPasskey: t('signInWithPasskey'),
        or: t('or'),
        loginFailed: t('loginFailed'),
        errors: errorLabels,
        switchAccount: t('switchAccount'),
        chooseInstitute: t('reAuthChooseInstitute'),
        role: tChoice('role'),
        noInstitutes: tChoice('noInstitutes'),
        roleName,
      },
    }),
    [t, tChoice, roleName, errorLabels],
  );

  const loginMutation = React.useMemo(() => getScopedLoginMutation(scope), [scope]);
  const passkeyLoginMutation = React.useCallback(() => passkeyLogin(scope), [scope]);

  return (
    <AuthProvider
      getPreferredLocale={authMutations.getPreferredLocale}
      savePreferredLocaleMutation={authMutations.savePreferredLocale}
      scope={scope}
      loginMutation={loginMutation}
      passkeyLoginMutation={passkeyLoginMutation}
      selectInstituteMutation={authMutations.selectInstitute}
      switchInstituteMutation={authMutations.switchInstitute}
      refreshMutation={authMutations.refresh}
      currentUserQuery={authMutations.currentUser}
      changePasswordMutation={authMutations.changePassword}
      logoutMutation={authMutations.logout}
      sessionExpiredLabels={sessionExpiredLabels}
    >
      <GraphQLBridge scopedStorage={scopedStorage}>
        <RefetchAfterReLogin />
        <AccountLocaleSync />
        <NuqsAdapter>
          <ThemeProvider nonce={nonce}>
            <TooltipProvider>{children}</TooltipProvider>
            <Toaster />
          </ThemeProvider>
        </NuqsAdapter>
      </GraphQLBridge>
    </AuthProvider>
  );
}
