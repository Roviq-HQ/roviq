import type { HelpSources } from '@roviq/ui';
import type { certificateTemplateHelp } from './certificate-template.help';

export const certificateTemplateHelpSources = {
  type: [
    'apps/web/src/app/[locale]/institute/(dashboard)/certificates/templates/template-form.tsx#TEMPLATE_TYPES',
    'apps/api-gateway/src/institute/certificate/dto/certificate-template.input.ts#CreateCertificateTemplateInput',
  ],
  templateContent: [
    'libs/shared/common-types/src/lib/certificate-template.ts#CERTIFICATE_SYSTEM_FIELDS',
    'libs/shared/common-types/src/lib/certificate-template.ts#certificateParagraphs',
    'apps/api-gateway/src/institute/certificate/certificate-template.service.ts#CertificateTemplateService.validated',
    'apps/api-gateway/src/institute/certificate/certificate.service.ts#CertificateService.factsUsed',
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
