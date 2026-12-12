import type { HelpSources } from '@roviq/ui';
import type { registerSenderHelp } from './register-sender.help';

const FORM =
  'apps/web/src/app/[locale]/admin/(dashboard)/monitoring/_components/register-sender-dialog.tsx';
const INPUT = 'apps/api-gateway/src/admin/messaging/dto/messaging-sender.dto.ts';

export const registerSenderHelpSources = {
  accessToken: [FORM, `${INPUT}#RegisterMessagingSenderInput.accessToken`],
  providerNumberId: [FORM, `${INPUT}#FindMessagingSenderNumbersInput.providerNumberId`],
  providerAccountId: [FORM, `${INPUT}#RegisterMessagingSenderInput.providerAccountId`],
  instituteDailyCap: [FORM, `${INPUT}#RegisterMessagingSenderInput.instituteDailyCap`],
} satisfies HelpSources<typeof registerSenderHelp>;
