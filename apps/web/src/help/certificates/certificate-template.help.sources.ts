import type { HelpSources } from '@roviq/ui';
import type { certificateTemplateHelp } from './certificate-template.help';

export const certificateTemplateHelpSources = {
  templateContent: [
    'libs/shared/common-types/src/lib/certificate-template.ts#CERTIFICATE_SYSTEM_FIELDS',
    'libs/shared/common-types/src/lib/certificate-template.ts#certificateParagraphs',
    'apps/api-gateway/src/institute/certificate/certificate-template.service.ts#CertificateTemplateService.validated',
  ],
  fields: [
    'apps/api-gateway/src/institute/certificate/certificate-template.service.ts#CertificateTemplateService.validated',
    'apps/api-gateway/src/institute/certificate/certificate.service.ts#CertificateService.typedValues',
  ],
  approvalChain: [
    'apps/api-gateway/src/institute/certificate/certificate-template.service.ts#CertificateTemplateService.approvalChain',
    'apps/api-gateway/src/institute/certificate/certificate.service.ts#CertificateService.decide',
  ],
} satisfies HelpSources<typeof certificateTemplateHelp>;
