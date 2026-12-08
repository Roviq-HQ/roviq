import { Injectable, Logger } from '@nestjs/common';
import {
  BusinessException,
  ErrorCode,
  type InstituteContext,
  normalizePrivacyNoticeText,
  PRIVACY_NOTICE_LANGUAGE_VALUES,
  type PrivacyNoticeLanguage,
  privacyNoticeTextProblem,
} from '@roviq/common-types';
import type { PublishPrivacyNoticeInput } from './dto/publish-privacy-notice.input.ts';
import { PrivacyNoticeRepository } from './repositories/privacy-notice.repository.ts';
import type {
  ActivePrivacyNoticeRecord,
  PrivacyNoticeText,
  PrivacyNoticeVersionRecord,
} from './repositories/types.ts';

function invalid(message: string): BusinessException {
  return new BusinessException(ErrorCode.PRIVACY_NOTICE_INVALID, message);
}

function isNoticeLanguage(language: string): language is PrivacyNoticeLanguage {
  return PRIVACY_NOTICE_LANGUAGE_VALUES.some((value) => value === language);
}

@Injectable()
export class PrivacyNoticeService {
  private readonly logger = new Logger(PrivacyNoticeService.name);

  constructor(private readonly repo: PrivacyNoticeRepository) {}

  active(ctx: InstituteContext): Promise<ActivePrivacyNoticeRecord | null> {
    return this.repo.findActive(ctx);
  }

  versions(ctx: InstituteContext): Promise<PrivacyNoticeVersionRecord[]> {
    return this.repo.listVersions(ctx);
  }

  async publish(
    ctx: InstituteContext,
    input: PublishPrivacyNoticeInput,
  ): Promise<ActivePrivacyNoticeRecord> {
    const notice = await this.repo.publish(ctx, this.toTexts(input));
    this.logger.log(`Privacy notice version ${notice.version} published`);
    return notice;
  }

  private toTexts(input: PublishPrivacyNoticeInput): PrivacyNoticeText[] {
    const texts = new Map<PrivacyNoticeLanguage, string>();
    for (const { language, content } of input.texts) {
      if (!isNoticeLanguage(language)) throw invalid(`texts: unknown language ${language}`);
      if (texts.has(language)) throw invalid(`texts.${language}: given more than once`);
      const text = normalizePrivacyNoticeText(content);
      const problem = privacyNoticeTextProblem(text);
      if (problem) throw invalid(`texts.${language}: ${problem}`);
      texts.set(language, text);
    }
    if (!texts.has('en')) throw invalid('texts.en: an English text is required');
    return [...texts].map(([language, content]) => ({ language, content }));
  }
}
