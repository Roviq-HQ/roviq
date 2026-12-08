// Guards

// Assertion helpers
export {
  assertInstituteWithReseller,
  assertPlatformContext,
  assertResellerContext,
  assertTenantContext,
} from './assertions.ts';
// Auth decorators
export { CurrentUser } from './decorators/current-user.decorator.ts';
// Scope decorators
export { InstituteScope, PlatformScope, ResellerScope } from './decorators/scope.decorator.ts';
export { GqlAuthGuard } from './guards/gql-auth.guard.ts';
export {
  createScopeGuard,
  InstituteScopeGuard,
  PlatformScopeGuard,
  ResellerScopeGuard,
} from './guards/scope.guard.ts';
