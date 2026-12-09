import type { HelpSources } from '@roviq/ui';
import type { planFormHelp } from './plan-form.help';

const FORM = 'apps/web/src/app/[locale]/reseller/(dashboard)/billing/plans/plan-form-dialog.tsx';

export const planFormHelpSources = {
  code: [FORM],
  amount: [FORM],
  interval: [FORM],
  trialDays: [
    FORM,
    'ee/apps/api-gateway/src/billing/reseller/subscription.service.ts#SubscriptionService.assignPlan',
    'ee/apps/api-gateway/src/billing/repositories/subscription.repository.ts#SubscriptionRepository.hadTrialOnPlan',
  ],
  limits: [
    FORM,
    'apps/api-gateway/src/files/file.service.ts#FileService.assertWithinQuota',
    'libs/backend/entitlements/src/entitlement.service.ts#EntitlementService.checkLimit',
  ],
  features: [
    FORM,
    'libs/backend/entitlements/src/feature.guard.ts#FeatureGuard.canActivate',
    'ee/apps/api-gateway/src/billing/entitlement-cache.consumer.ts#EntitlementCacheConsumer',
  ],
} satisfies HelpSources<typeof planFormHelp>;
