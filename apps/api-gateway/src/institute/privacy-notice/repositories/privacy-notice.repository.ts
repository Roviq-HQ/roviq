import type { InstituteContext } from '@roviq/common-types';
import type {
  ActivePrivacyNoticeRecord,
  PrivacyNoticeText,
  PrivacyNoticeVersionRecord,
} from './types.ts';

export abstract class PrivacyNoticeRepository {
  abstract findActive(ctx: InstituteContext): Promise<ActivePrivacyNoticeRecord | null>;
  /** Every version, newest first. */
  abstract listVersions(ctx: InstituteContext): Promise<PrivacyNoticeVersionRecord[]>;
  /** Retires the active notice and stores the next version, one publish of an institute at a time. */
  abstract publish(
    ctx: InstituteContext,
    texts: readonly PrivacyNoticeText[],
  ): Promise<ActivePrivacyNoticeRecord>;
}
