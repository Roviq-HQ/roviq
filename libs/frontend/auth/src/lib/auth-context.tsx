'use client';

import type { AuthScope } from '@roviq/common-types';
import * as React from 'react';
import { AuthRequestError, isAppError } from './error-utils';
import { checkIsImpersonated, isTokenExpired, tokenRequiresPasswordChange } from './jwt-decode';
import type { SessionExpiredDialogProps } from './session-expired-dialog';
import { SessionExpiredDialog } from './session-expired-dialog';
import { createScopedTokenStorage } from './token-storage';
import type { AuthState, AuthUser, LoginInput, LoginResult, MembershipInfo } from './types';

interface AuthContextValue extends AuthState {
  preferredLocale: string | null;
  isLocaleLoading: boolean;
  localePreferenceError: boolean;
  reloadPreferredLocale: () => void;
  savePreferredLocale: (locale: string | null) => Promise<void>;
  scope: AuthScope;
  sessionExpired: boolean;
  /** Increments each time the session-expired dialog signs the user back in; data loaded before must be fetched again. */
  sessionRestores: number;
  needsInstituteSelection: boolean;
  memberships: MembershipInfo[] | null;
  isImpersonated: boolean;
  impersonationEnded: boolean;
  /** The signed-in account must change its password; nothing else of the app may be used. */
  mustChangePassword: boolean;
  /** Record that the server refused a request with PASSWORD_CHANGE_REQUIRED. */
  markPasswordChangeRequired: () => void;
  login: (input: LoginInput) => Promise<void>;
  loginWithPasskey: () => Promise<void>;
  /**
   * Signs the same person back in from the session-expired dialog without leaving the page. A
   * person of several institutes goes back into the one they were in; if it is not among their
   * memberships any more, the outcome lists the institutes to choose from.
   */
  reAuthenticate: (input: LoginInput | 'passkey') => Promise<ReAuthOutcome>;
  /** Finishes a re-authentication that returned `chooseInstitute`. */
  completeReAuthentication: (membershipId: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  /**
   * Asks the server whether the stored session still works. A dead one is cleared without the
   * session-expired dialog, so a sign-in page can show its form instead of redirecting.
   */
  verifySession: () => Promise<boolean>;
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  selectInstitute: (membershipId: string) => Promise<void>;
  /** Drops a sign-in that is waiting for the person to choose an institute. */
  cancelInstituteSelection: () => void;
  switchInstitute: (membershipId: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  notifyImpersonationEnded: () => void;
  clearImpersonationEnded: () => void;
}

export type ReAuthOutcome =
  | { kind: 'signed-in' }
  | { kind: 'chooseInstitute'; memberships: MembershipInfo[] };

const AuthContext = React.createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  getPreferredLocale: (accessToken: string) => Promise<string | null>;
  savePreferredLocaleMutation: (
    locale: string | null,
    accessToken: string,
  ) => Promise<string | null>;
  scope?: AuthScope;
  loginMutation: (input: LoginInput) => Promise<LoginResult>;
  passkeyLoginMutation?: () => Promise<LoginResult>;
  selectInstituteMutation: (
    selectionToken: string,
    membershipId: string,
  ) => Promise<{
    accessToken: string;
    refreshToken: string;
    user: AuthUser;
  }>;
  switchInstituteMutation?: (
    membershipId: string,
    accessToken: string,
    currentRefreshToken: string,
  ) => Promise<{
    accessToken: string;
    refreshToken: string;
    user: AuthUser;
  }>;
  refreshMutation: (refreshToken: string) => Promise<{
    accessToken: string;
    refreshToken: string;
    user: AuthUser;
  }>;
  /** Loads the user an access token acts as. Needed for the tab to adopt an impersonation token. */
  currentUserQuery?: (accessToken: string) => Promise<AuthUser>;
  changePasswordMutation?: (
    currentPassword: string,
    newPassword: string,
    accessToken: string,
  ) => Promise<boolean>;
  logoutMutation: (accessToken: string, currentRefreshToken: string) => Promise<void>;
  onAuthError?: () => void;
  sessionExpiredLabels?: SessionExpiredDialogProps['labels'];
  children: React.ReactNode;
}

export function AuthProvider({
  getPreferredLocale,
  savePreferredLocaleMutation,
  scope = 'institute',
  loginMutation,
  passkeyLoginMutation,
  selectInstituteMutation,
  switchInstituteMutation,
  refreshMutation,
  currentUserQuery,
  changePasswordMutation,
  logoutMutation,
  onAuthError,
  sessionExpiredLabels,
  children,
}: AuthProviderProps) {
  // Use scoped storage so tokens from different scopes don't collide
  const tokenStorage = React.useMemo(() => createScopedTokenStorage(scope), [scope]);

  const [sessionExpired, setSessionExpired] = React.useState(false);
  const [sessionRestores, setSessionRestores] = React.useState(0);
  const [needsInstituteSelection, setNeedsInstituteSelection] = React.useState(false);
  const [pendingSelectionToken, setPendingSelectionToken] = React.useState<string | null>(null);
  const [memberships, setMemberships] = React.useState<MembershipInfo[] | null>(null);
  const [impersonationEnded, setImpersonationEnded] = React.useState(false);
  // Set when the server refuses a request although the token did not carry the flag yet.
  const [passwordChangeRefused, setPasswordChangeRefused] = React.useState(false);

  // Check for impersonation session first (sessionStorage, dies with tab)
  const impersonationToken =
    typeof window !== 'undefined' ? sessionStorage.getItem('roviq-impersonation-token') : null;

  const [state, setState] = React.useState<AuthState>({
    user: null,
    tokens: null,
    isAuthenticated: false,
    isLoading: true,
  });

  const refreshTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshInFlightRef = React.useRef<{
    refreshToken: string;
    result: ReturnType<AuthProviderProps['refreshMutation']>;
  } | null>(null);
  // The server rotates the refresh token and treats a second use of the old one as theft,
  // revoking every session. In this tab, callers holding the same token share one request.
  // Across tabs (the refresh token is shared through localStorage) refreshes take turns under a
  // browser lock and each reads the token again once it holds the lock, so a tab never sends a
  // token another tab has just rotated.
  const refreshOnce = React.useCallback(
    (refreshToken: string) => {
      const inFlight = refreshInFlightRef.current;
      if (inFlight?.refreshToken === refreshToken) return inFlight.result;
      const send = () => refreshMutation(tokenStorage.getRefreshToken() ?? refreshToken);
      const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
      const result = (locks ? locks.request(`roviq-token-refresh:${scope}`, send) : send()).finally(
        () => {
          if (refreshInFlightRef.current?.result === result) refreshInFlightRef.current = null;
        },
      );
      refreshInFlightRef.current = { refreshToken, result };
      return result;
    },
    [refreshMutation, scope, tokenStorage],
  );
  // True while the session comes only from storage: the server may have revoked it since.
  const unverifiedSessionRef = React.useRef(false);
  const prevTenantIdRef = React.useRef<string | undefined>(undefined);

  // Derive isImpersonated from impersonation token or current access token
  const isImpersonated = React.useMemo(
    () =>
      checkIsImpersonated(impersonationToken) ||
      checkIsImpersonated(state.tokens?.accessToken ?? null),
    [impersonationToken, state.tokens?.accessToken],
  );

  const mustChangePassword =
    state.isAuthenticated &&
    !isImpersonated &&
    (passwordChangeRefused || tokenRequiresPasswordChange(state.tokens?.accessToken));

  const markPasswordChangeRequired = React.useCallback(() => {
    setPasswordChangeRefused(true);
  }, []);

  // Capture tenantId when session expires so re-login can auto-select the same institute
  React.useEffect(() => {
    if (sessionExpired) {
      prevTenantIdRef.current = state.user?.tenantId;
    } else {
      prevTenantIdRef.current = undefined;
    }
  }, [sessionExpired, state.user?.tenantId]);

  const scheduleRefresh = React.useCallback(
    (accessToken: string) => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
      }

      const parts = accessToken.split('.');
      if (parts.length !== 3) return;

      try {
        const payload = JSON.parse(atob(parts[1] as string));
        const expiresIn = payload.exp * 1000 - Date.now() - 60_000;
        if (expiresIn <= 0) return;

        refreshTimerRef.current = setTimeout(async () => {
          try {
            const refreshToken = tokenStorage.getRefreshToken();
            if (!refreshToken) return;
            const result = await refreshOnce(refreshToken);
            tokenStorage.setTokens({
              accessToken: result.accessToken,
              refreshToken: result.refreshToken,
            });
            tokenStorage.setUser(result.user);
            setState({
              user: result.user,
              tokens: {
                accessToken: result.accessToken,
                refreshToken: result.refreshToken,
              },
              isAuthenticated: true,
              isLoading: false,
            });
            scheduleRefresh(result.accessToken);
          } catch (err) {
            // If password was changed, clear all state and force re-login
            if (isAppError(err, 'PASSWORD_CHANGED')) {
              tokenStorage.clear();
              if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
              setState({
                user: null,
                tokens: null,
                isAuthenticated: false,
                isLoading: false,
              });
              onAuthError?.();
              return;
            }
            setSessionExpired(true);
            onAuthError?.();
          }
        }, expiresIn);
      } catch {
        // Invalid token, ignore
      }
    },
    [refreshOnce, onAuthError, tokenStorage],
  );

  // Restore session on mount
  React.useEffect(() => {
    // An impersonation tab acts as the impersonated user, whatever session of
    // the impersonator's own happens to exist in this browser.
    const impersonation =
      typeof window !== 'undefined' ? sessionStorage.getItem('roviq-impersonation-token') : null;
    if (impersonation && currentUserQuery && !isTokenExpired(impersonation)) {
      let cancelled = false;
      currentUserQuery(impersonation)
        .then((impersonatedUser) => {
          if (cancelled) return;
          setState({
            user: impersonatedUser,
            tokens: { accessToken: impersonation, refreshToken: '' },
            isAuthenticated: true,
            isLoading: false,
          });
        })
        .catch(() => {
          if (cancelled) return;
          sessionStorage.removeItem('roviq-impersonation-token');
          setState({ user: null, tokens: null, isAuthenticated: false, isLoading: false });
        });
      return () => {
        cancelled = true;
      };
    }

    const accessToken = tokenStorage.getAccessToken();
    const refreshToken = tokenStorage.getRefreshToken();
    const user = tokenStorage.getUser();

    // If valid tokens exist, restore authenticated state and memberships
    if (accessToken && user && !isTokenExpired(accessToken)) {
      unverifiedSessionRef.current = true;
      setState({
        user,
        tokens: { accessToken, refreshToken: refreshToken ?? '' },
        isAuthenticated: true,
        isLoading: false,
      });
      setMemberships(tokenStorage.getMemberships());
      scheduleRefresh(accessToken);
    } else if (refreshToken) {
      refreshOnce(refreshToken)
        .then((result) => {
          tokenStorage.setTokens({
            accessToken: result.accessToken,
            refreshToken: result.refreshToken,
          });
          tokenStorage.setUser(result.user);
          setState({
            user: result.user,
            tokens: {
              accessToken: result.accessToken,
              refreshToken: result.refreshToken,
            },
            isAuthenticated: true,
            isLoading: false,
          });
          scheduleRefresh(result.accessToken);
        })
        .catch(() => {
          tokenStorage.clear();
          setState({
            user: null,
            tokens: null,
            isAuthenticated: false,
            isLoading: false,
          });
        });
    } else {
      // The selection token of an unfinished multi-institute sign-in lives only in memory, so a
      // list left in storage without a session can never be chosen from.
      tokenStorage.clearMemberships();
      setState((s) => ({ ...s, isLoading: false }));
    }

    return () => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
      }
    };
  }, [currentUserQuery, refreshOnce, scheduleRefresh, tokenStorage]);

  const handleLoginResult = React.useCallback(
    async (result: LoginResult) => {
      setPasswordChangeRefused(false);
      unverifiedSessionRef.current = false;
      if (result.accessToken && result.refreshToken && result.user) {
        tokenStorage.setTokens({
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
        });
        tokenStorage.setUser(result.user);
        setState({
          user: result.user,
          tokens: {
            accessToken: result.accessToken,
            refreshToken: result.refreshToken,
          },
          isAuthenticated: true,
          isLoading: false,
        });
        scheduleRefresh(result.accessToken);
      } else if (result.requiresInstituteSelection && result.memberships && result.selectionToken) {
        // Held in memory only: a reload drops the unfinished sign-in and shows the form again.
        setMemberships(result.memberships);
        setPendingSelectionToken(result.selectionToken);
        setNeedsInstituteSelection(true);
      }
    },
    [scheduleRefresh, tokenStorage],
  );

  const login = React.useCallback(
    async (input: LoginInput) => {
      const result = await loginMutation(input);
      await handleLoginResult(result);
    },
    [loginMutation, handleLoginResult],
  );

  const loginWithPasskey = React.useCallback(async () => {
    if (!passkeyLoginMutation) {
      throw new Error('Passkey login is not configured');
    }
    const result = await passkeyLoginMutation();
    await handleLoginResult(result);
  }, [passkeyLoginMutation, handleLoginResult]);

  const clearAllState = React.useCallback(() => {
    tokenStorage.clear();
    setPasswordChangeRefused(false);
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
    }
    setNeedsInstituteSelection(false);
    setMemberships(null);
    setState({
      user: null,
      tokens: null,
      isAuthenticated: false,
      isLoading: false,
    });
  }, [tokenStorage]);

  /** Exchanges a selection token for the session of one membership and stores it. */
  const applySelection = React.useCallback(
    async (selectionToken: string, membershipId: string) => {
      const result = await selectInstituteMutation(selectionToken, membershipId).catch(
        (err: unknown) => {
          // The selection token is single-purpose and short-lived; once the
          // server rejects it the only way forward is a fresh login.
          if (isAppError(err, 'SESSION_EXPIRED')) clearAllState();
          throw err;
        },
      );
      tokenStorage.setTokens({
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      });
      tokenStorage.setUser(result.user);
      setState({
        user: result.user,
        tokens: {
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
        },
        isAuthenticated: true,
        isLoading: false,
      });
      scheduleRefresh(result.accessToken);
    },
    [selectInstituteMutation, scheduleRefresh, clearAllState, tokenStorage],
  );

  const selectInstitute = React.useCallback(
    async (membershipId: string) => {
      if (!pendingSelectionToken) {
        clearAllState();
        throw new AuthRequestError('Session expired', 'SESSION_EXPIRED');
      }
      await applySelection(pendingSelectionToken, membershipId);
      // The institute switcher reads the memberships after a reload.
      if (memberships) tokenStorage.setMemberships(memberships);
      setNeedsInstituteSelection(false);
      setPendingSelectionToken(null);
    },
    [applySelection, pendingSelectionToken, clearAllState, memberships, tokenStorage],
  );

  const cancelInstituteSelection = React.useCallback(() => {
    setNeedsInstituteSelection(false);
    setPendingSelectionToken(null);
    setMemberships(null);
  }, []);

  // The selection token of a dialog re-login waiting for the person to pick an institute. Kept
  // out of `pendingSelectionToken`, which guarded pages treat as signed out.
  const reAuthSelectionRef = React.useRef<string | null>(null);

  const reAuthenticate = React.useCallback(
    async (input: LoginInput | 'passkey'): Promise<ReAuthOutcome> => {
      let result: LoginResult;
      if (input === 'passkey') {
        if (!passkeyLoginMutation) throw new Error('Passkey login is not configured');
        result = await passkeyLoginMutation();
      } else {
        result = await loginMutation(input);
      }
      if (!(result.requiresInstituteSelection && result.memberships && result.selectionToken)) {
        await handleLoginResult(result);
        return { kind: 'signed-in' };
      }
      tokenStorage.setMemberships(result.memberships);
      setMemberships(result.memberships);
      const same = result.memberships.find((m) => m.tenantId === prevTenantIdRef.current);
      if (same) {
        await applySelection(result.selectionToken, same.membershipId);
        return { kind: 'signed-in' };
      }
      reAuthSelectionRef.current = result.selectionToken;
      return { kind: 'chooseInstitute', memberships: result.memberships };
    },
    [applySelection, handleLoginResult, loginMutation, passkeyLoginMutation, tokenStorage],
  );

  const completeReAuthentication = React.useCallback(
    async (membershipId: string) => {
      const selectionToken = reAuthSelectionRef.current;
      if (!selectionToken) throw new AuthRequestError('Session expired', 'SESSION_EXPIRED');
      await applySelection(selectionToken, membershipId);
      reAuthSelectionRef.current = null;
    },
    [applySelection],
  );

  const switchInstitute = React.useCallback(
    async (membershipId: string) => {
      const accessToken = tokenStorage.getAccessToken();
      const refreshToken = tokenStorage.getRefreshToken();
      if (!accessToken || !refreshToken) throw new Error('No access token');

      if (switchInstituteMutation) {
        const result = await switchInstituteMutation(membershipId, accessToken, refreshToken);
        tokenStorage.setTokens({
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
        });
        tokenStorage.setUser(result.user);
        setState({
          user: result.user,
          tokens: {
            accessToken: result.accessToken,
            refreshToken: result.refreshToken,
          },
          isAuthenticated: true,
          isLoading: false,
        });
        scheduleRefresh(result.accessToken);
      } else {
        throw new Error('switchInstituteMutation is required for institute switching');
      }
    },
    [switchInstituteMutation, scheduleRefresh, tokenStorage],
  );

  const logout = React.useCallback(async () => {
    try {
      const accessToken = tokenStorage.getAccessToken();
      const refreshToken = tokenStorage.getRefreshToken();
      if (accessToken && refreshToken) await logoutMutation(accessToken, refreshToken);
    } catch {
      // Ignore errors during logout
    }
    tokenStorage.clear();
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
    }
    setPasswordChangeRefused(false);
    setNeedsInstituteSelection(false);
    setMemberships(null);
    setState({
      user: null,
      tokens: null,
      isAuthenticated: false,
      isLoading: false,
    });
  }, [logoutMutation, tokenStorage]);

  const changePassword = React.useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (!changePasswordMutation) {
        throw new Error('changePasswordMutation is required to change password');
      }
      const accessToken = tokenStorage.getAccessToken();
      if (!accessToken) throw new Error('No access token');
      await changePasswordMutation(currentPassword, newPassword, accessToken);
      // ROV-96 — server revoked ALL refresh tokens (including this session's).
      // Drop local tokens + state so the UI bounces the user back to login;
      // they re-authenticate with the new password. clearAllState mirrors
      // logout() but skips the no-op server call (token is already revoked).
      clearAllState();
      onAuthError?.();
    },
    [changePasswordMutation, clearAllState, onAuthError, tokenStorage],
  );

  const refreshSession = React.useCallback(async () => {
    const refreshToken = tokenStorage.getRefreshToken();
    if (!refreshToken) throw new AuthRequestError('No refresh token', 'SESSION_EXPIRED');
    const result = await refreshOnce(refreshToken).catch((err: unknown) => {
      // The server ended the session before the token ran out (revoked, account suspended).
      // Without this the page stays up showing empty data and no way to sign in again.
      if (isAppError(err, 'SESSION_EXPIRED')) setSessionExpired(true);
      throw err;
    });
    tokenStorage.setTokens({
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    });
    tokenStorage.setUser(result.user);
    setState({
      user: result.user,
      tokens: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
      isAuthenticated: true,
      isLoading: false,
    });
    scheduleRefresh(result.accessToken);
  }, [refreshOnce, scheduleRefresh, tokenStorage]);

  const verifySession = React.useCallback(async () => {
    if (typeof window !== 'undefined' && sessionStorage.getItem('roviq-impersonation-token')) {
      return true;
    }
    if (!unverifiedSessionRef.current) return true;
    const refreshToken = tokenStorage.getRefreshToken();
    if (!refreshToken) {
      clearAllState();
      return false;
    }
    try {
      const result = await refreshOnce(refreshToken);
      tokenStorage.setTokens({
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      });
      tokenStorage.setUser(result.user);
      setState({
        user: result.user,
        tokens: { accessToken: result.accessToken, refreshToken: result.refreshToken },
        isAuthenticated: true,
        isLoading: false,
      });
      scheduleRefresh(result.accessToken);
      unverifiedSessionRef.current = false;
      return true;
    } catch {
      clearAllState();
      return false;
    }
  }, [clearAllState, refreshOnce, scheduleRefresh, tokenStorage]);

  const getAccessToken = React.useCallback(() => {
    // Prefer impersonation token if present (sessionStorage, dies with tab)
    if (typeof window !== 'undefined') {
      const impToken = sessionStorage.getItem('roviq-impersonation-token');
      if (impToken) return impToken;
    }
    return tokenStorage.getAccessToken();
  }, [tokenStorage]);

  const [localePreference, setLocalePreference] = React.useState<{
    userId: string;
    locale: string | null;
    loading: boolean;
    error: boolean;
  } | null>(null);
  const [localeReload, reloadPreferredLocale] = React.useReducer((n: number) => n + 1, 0);
  const localeRequest = React.useRef(0);
  const localeUserId = state.user?.id;

  // biome-ignore lint/correctness/useExhaustiveDependencies: localeReload is the retry trigger; bumping it refetches
  React.useEffect(() => {
    const request = ++localeRequest.current;
    const accessToken = getAccessToken();
    // The server refuses every other request until the password is changed.
    if (!localeUserId || !accessToken || mustChangePassword) {
      setLocalePreference(null);
      return;
    }
    setLocalePreference({ userId: localeUserId, locale: null, loading: true, error: false });
    getPreferredLocale(accessToken).then(
      (locale) => {
        if (request === localeRequest.current) {
          setLocalePreference({ userId: localeUserId, locale, loading: false, error: false });
        }
      },
      () => {
        if (request === localeRequest.current) {
          setLocalePreference({ userId: localeUserId, locale: null, loading: false, error: true });
        }
      },
    );
    return () => {
      ++localeRequest.current;
    };
  }, [localeUserId, getAccessToken, getPreferredLocale, localeReload, mustChangePassword]);

  const savePreferredLocale = React.useCallback(
    async (locale: string | null) => {
      const accessToken = getAccessToken();
      if (!localeUserId || !accessToken || isImpersonated)
        throw new Error('Account preferences unavailable');
      const request = ++localeRequest.current;
      const savedLocale = await savePreferredLocaleMutation(locale, accessToken);
      if (request !== localeRequest.current)
        throw new Error('Account changed while saving language');
      setLocalePreference({
        userId: localeUserId,
        locale: savedLocale,
        loading: false,
        error: false,
      });
    },
    [getAccessToken, isImpersonated, localeUserId, savePreferredLocaleMutation],
  );

  const currentLocalePreference =
    localePreference?.userId === localeUserId ? localePreference : null;
  const preferredLocale = currentLocalePreference?.locale ?? null;
  const isLocaleLoading = Boolean(localeUserId) && (currentLocalePreference?.loading ?? true);
  const localePreferenceError = currentLocalePreference?.error ?? false;

  const getRefreshToken = React.useCallback(() => {
    if (typeof window !== 'undefined' && sessionStorage.getItem('roviq-impersonation-token')) {
      return null;
    }
    return tokenStorage.getRefreshToken();
  }, [tokenStorage]);

  const notifyImpersonationEnded = React.useCallback(() => {
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('roviq-impersonation-token');
    }
    setImpersonationEnded(true);
  }, []);

  const clearImpersonationEnded = React.useCallback(() => {
    setImpersonationEnded(false);
  }, []);

  const handleReLoginSuccess = React.useCallback(() => {
    setSessionExpired(false);
    setSessionRestores((n) => n + 1);
    // The same user signs back in, so the effect keyed on the user id would keep a failed load.
    reloadPreferredLocale();
  }, []);

  const handleSwitchAccount = React.useCallback(async () => {
    setSessionExpired(false);
    await logout();
  }, [logout]);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      ...state,
      preferredLocale,
      isLocaleLoading,
      localePreferenceError,
      reloadPreferredLocale,
      savePreferredLocale,
      scope,
      sessionExpired,
      sessionRestores,
      needsInstituteSelection,
      memberships,
      isImpersonated,
      impersonationEnded,
      mustChangePassword,
      markPasswordChangeRequired,
      login,
      loginWithPasskey,
      reAuthenticate,
      completeReAuthentication,
      logout,
      refreshSession,
      verifySession,
      getAccessToken,
      getRefreshToken,
      selectInstitute,
      cancelInstituteSelection,
      switchInstitute,
      changePassword,
      notifyImpersonationEnded,
      clearImpersonationEnded,
    }),
    [
      state,
      preferredLocale,
      isLocaleLoading,
      localePreferenceError,
      savePreferredLocale,
      scope,
      sessionExpired,
      sessionRestores,
      needsInstituteSelection,
      memberships,
      isImpersonated,
      impersonationEnded,
      mustChangePassword,
      markPasswordChangeRequired,
      login,
      loginWithPasskey,
      reAuthenticate,
      completeReAuthentication,
      logout,
      refreshSession,
      verifySession,
      getAccessToken,
      getRefreshToken,
      selectInstitute,
      cancelInstituteSelection,
      switchInstitute,
      changePassword,
      notifyImpersonationEnded,
      clearImpersonationEnded,
    ],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      <SessionExpiredDialog
        open={sessionExpired}
        username={state.user?.username}
        onLoginSuccess={handleReLoginSuccess}
        onSwitchAccount={handleSwitchAccount}
        labels={sessionExpiredLabels}
      />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = React.useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

export { AuthContext };
