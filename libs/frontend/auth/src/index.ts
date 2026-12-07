export { AuthContext, AuthProvider, useAuth } from './lib/auth-context';
export { createAuthMutations } from './lib/auth-mutations';
export type { AuthErrorKey, AuthErrorLabels, ClientErrorKind } from './lib/error-utils';
export {
  AUTH_CLIENT_ERROR_KINDS,
  AUTH_ERROR_CODES,
  AuthRequestError,
  classifyClientError,
  extractErrorCode,
  isAppError,
  isRefreshRefused,
  resolveAuthErrorMessage,
} from './lib/error-utils';
export type { InstituteChoiceListLabels } from './lib/institute-choice-list';
export { InstituteChoiceList } from './lib/institute-choice-list';
export { checkIsImpersonated, decodeJwt, isTokenExpired } from './lib/jwt-decode';
export type { LoginFormProps } from './lib/login-form';
export { LoginForm } from './lib/login-form';
export type {
  PasskeyManagerLabels,
  PasskeyManagerMutations,
  PasskeyManagerProps,
} from './lib/passkey-manager';
export { PasskeyManager } from './lib/passkey-manager';
export type {
  PasswordChangeFormLabels,
  PasswordChangeFormProps,
} from './lib/password-change-form';
export { PasswordChangeForm } from './lib/password-change-form';
export { ProtectedRoute } from './lib/protected-route';
export type { ReAuthFormLabels } from './lib/reauth-form';
export { sanitizeReturnUrl } from './lib/safe-return-url';
export type {
  SessionExpiredDialogLabels,
  SessionExpiredDialogProps,
} from './lib/session-expired-dialog';
export { SessionExpiredDialog } from './lib/session-expired-dialog';
export { createScopedTokenStorage } from './lib/token-storage';
export type {
  AuthScope,
  AuthState,
  AuthTokens,
  AuthUser,
  LoginInput,
  LoginResult,
  MembershipInfo,
  PasskeyAuthOptions,
  PasskeyInfo,
  SessionInfo,
  Tenant,
} from './lib/types';
export { useSessions } from './lib/use-sessions';
