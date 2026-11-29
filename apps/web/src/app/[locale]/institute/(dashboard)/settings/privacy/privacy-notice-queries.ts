import { gql } from '@roviq/graphql';
import type {
  ActivePrivacyNoticeQuery,
  PrivacyNoticesQuery,
} from './privacy-notice-queries.generated';

export const ACTIVE_PRIVACY_NOTICE = gql`
  query ActivePrivacyNotice {
    activePrivacyNotice {
      version
      publishedAt
      texts {
        id
        language
        content
      }
    }
  }
`;

export const PRIVACY_NOTICES = gql`
  query PrivacyNotices {
    privacyNotices {
      version
      isActive
      publishedAt
      languages
      consentCount
      guardianCount
    }
  }
`;

export const PUBLISH_PRIVACY_NOTICE = gql`
  mutation PublishPrivacyNotice($input: PublishPrivacyNoticeInput!) {
    publishPrivacyNotice(input: $input) {
      version
    }
  }
`;

export type ActivePrivacyNotice = NonNullable<ActivePrivacyNoticeQuery['activePrivacyNotice']>;
export type PrivacyNoticeText = ActivePrivacyNotice['texts'][number];
export type PrivacyNoticeVersion = PrivacyNoticesQuery['privacyNotices'][number];

/** The text in the reader's language, else in English. */
export function noticeTextFor(
  notice: ActivePrivacyNotice,
  locale: string,
): PrivacyNoticeText | undefined {
  const inLanguage = (language: string) => notice.texts.find((text) => text.language === language);
  return inLanguage(locale) ?? inLanguage('en');
}
