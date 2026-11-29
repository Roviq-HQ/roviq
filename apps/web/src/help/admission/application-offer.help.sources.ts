import type { HelpSources } from '@roviq/ui';
import type { applicationOfferHelp } from './application-offer.help';

export const applicationOfferHelpSources = {
  acceptBy: [
    'apps/api-gateway/src/institute/admission/admission.service.ts#AdmissionService.resolveOfferDeadline',
    'apps/api-gateway/src/institute/admission/admission.service.ts#AdmissionService.extendApplicationOffer',
    'apps/api-gateway/src/institute/admission/admission.service.ts#AdmissionService.assertOfferOpen',
    'apps/api-gateway/src/institute/admission/offer-expiry.ts',
    'apps/api-gateway/src/institute/admission/workflows/offer-expiry.schedule.ts',
  ],
} satisfies HelpSources<typeof applicationOfferHelp>;
