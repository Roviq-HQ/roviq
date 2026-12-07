import type { MockLink } from '@apollo/client/testing';
import { gql } from '@roviq/graphql';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GraphQLError } from 'graphql';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';
import { ACTIVE_PRIVACY_NOTICE } from '../../privacy/privacy-notice-queries';
import ConsentDashboardPage from '../page';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { instituteConsent } = testIds;
const STUDENT = 'student-1';
const PURPOSE = 'PHOTO_VIDEO_MARKETING';
const GRANTED = 'WHATSAPP_COMMUNICATION';

const PROFILE = gql`
  query ConsentMyProfile {
    myProfile {
      ... on MyGuardianProfile {
        type
        children {
          studentProfileId
          firstName
          lastName
          relationship
          isPrimaryContact
        }
      }
      ... on MyStudentProfile {
        type
      }
      ... on MyStaffProfile {
        type
      }
    }
  }
`;
const STATUS = gql`
  query MyConsentStatus {
    myConsentStatus {
      studentProfileId
      purpose
      isGranted
      lastUpdatedAt
    }
  }
`;
const GRANT = gql`
  mutation GrantConsent($input: GrantConsentInput!) {
    grantConsent(input: $input) {
      id
    }
  }
`;

const forever = { maxUsageCount: Number.POSITIVE_INFINITY };
const profile = {
  request: { query: PROFILE },
  result: {
    data: {
      myProfile: {
        __typename: 'MyGuardianProfile',
        type: 'guardian',
        children: [
          {
            __typename: 'LinkedChild',
            studentProfileId: STUDENT,
            firstName: { en: 'Asha' },
            lastName: { en: 'Rao' },
            relationship: 'MOTHER',
            isPrimaryContact: true,
          },
        ],
      },
    },
  },
  ...forever,
};
const status = {
  request: { query: STATUS },
  result: {
    data: {
      myConsentStatus: [
        {
          __typename: 'ConsentStatus',
          studentProfileId: STUDENT,
          purpose: GRANTED,
          isGranted: true,
          lastUpdatedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    },
  },
  ...forever,
};
const noticeData = (version: number | null) => ({
  activePrivacyNotice:
    version === null
      ? null
      : {
          __typename: 'ActivePrivacyNoticeModel',
          version,
          publishedAt: '2026-11-20T06:00:00.000Z',
          texts: ['en', 'hi'].map((language) => ({
            __typename: 'PrivacyNoticeTextModel',
            id: `v${version}-${language}`,
            language,
            content: `text ${version} ${language}`,
          })),
        },
});
const notice = (version: number | null, count = Number.POSITIVE_INFINITY) => ({
  request: { query: ACTIVE_PRIVACY_NOTICE },
  result: { data: noticeData(version) },
  maxUsageCount: count,
});
const grantMock = (privacyNoticeId: string, code?: string) => ({
  request: {
    query: GRANT,
    variables: { input: { studentProfileId: STUDENT, purpose: PURPOSE, privacyNoticeId } },
  },
  result: code
    ? { errors: [new GraphQLError('server text', { extensions: { code } })] }
    : { data: { grantConsent: { __typename: 'ConsentRecordModel', id: 'consent-1' } } },
});

function renderPage(mocks: MockLink.MockedResponse[], locale: 'en' | 'hi' = 'en') {
  renderWithProviders(<ConsentDashboardPage />, {
    locale,
    apolloMocks: [profile, status, ...mocks],
  });
}
const toggle = (purpose: string) => screen.findByTestId(instituteConsent.toggle(purpose));

beforeEach(() => vi.clearAllMocks());

describe('consent page and the privacy notice', () => {
  it.each([
    ['en', 'Asha Rao'],
    ['hi', 'Asha Rao'],
  ] as const)(
    'shows the notice in %s and sends the id of the text shown',
    async (locale, child) => {
      renderPage([notice(1), grantMock(`v1-${locale}`)], locale);
      await userEvent.click(await toggle(PURPOSE));
      const dialog = within(await screen.findByTestId(instituteConsent.grantDialog));
      expect(dialog.getByTestId(instituteConsent.grantNotice)).toHaveTextContent(
        `text 1 ${locale}`,
      );
      expect(dialog.getByText(new RegExp(child))).toBeInTheDocument();
      expect(toast.success).not.toHaveBeenCalled();
      await userEvent.click(dialog.getByTestId(instituteConsent.grantConfirm));
      await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId(instituteConsent.grantDialog)).not.toBeInTheDocument();
    },
  );

  it('sends nothing when the guardian cancels', async () => {
    renderPage([notice(1)]);
    await userEvent.click(await toggle(PURPOSE));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId(instituteConsent.grantDialog)).not.toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('closes giving and keeps withdrawing while no notice is published', async () => {
    renderPage([notice(null)]);
    expect(await screen.findByTestId(instituteConsent.noticeMissing)).toHaveTextContent(
      'Ask the institute office',
    );
    expect(await toggle(PURPOSE)).toBeDisabled();
    expect(await toggle(GRANTED)).toBeEnabled();
    expect(screen.queryByTestId(instituteConsent.noticeLink)).not.toBeInTheDocument();
    await userEvent.click(await toggle(GRANTED));
    expect(await screen.findByTestId(instituteConsent.withdrawDialog)).toBeInTheDocument();
  });

  it('shows the new notice and asks again when it changed meanwhile', async () => {
    renderPage([
      notice(1, 1),
      grantMock('v1-en', 'PRIVACY_NOTICE_OUTDATED'),
      notice(2),
      grantMock('v2-en'),
    ]);
    await userEvent.click(await toggle(PURPOSE));
    await userEvent.click(await screen.findByTestId(instituteConsent.grantConfirm));
    expect(await screen.findByTestId(instituteConsent.noticeChanged)).toBeInTheDocument();
    expect(screen.getByTestId(instituteConsent.grantNotice)).toHaveTextContent('text 2 en');
    expect(toast.error).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId(instituteConsent.grantConfirm));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Consent granted'));
  });

  it.each(['PRIVACY_NOTICE_OUTDATED', 'PRIVACY_NOTICE_NOT_PUBLISHED'])(
    'says the consent was not given when the new notice cannot be loaded after %s',
    async (code) => {
      renderPage([
        notice(1, 1),
        grantMock('v1-en', code),
        { request: { query: ACTIVE_PRIVACY_NOTICE }, error: new Error('offline') },
      ]);
      await userEvent.click(await toggle(PURPOSE));
      await userEvent.click(await screen.findByTestId(instituteConsent.grantConfirm));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not grant consent'));
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.success).not.toHaveBeenCalled();
      expect(screen.queryByTestId(instituteConsent.noticeChanged)).not.toBeInTheDocument();
      // What was on the page stays, so the guardian can read it and try again.
      expect(screen.getByTestId(instituteConsent.title)).toBeInTheDocument();
    },
  );

  it('closes the dialog and says so when no notice is published any more', async () => {
    renderPage([notice(1, 1), grantMock('v1-en', 'PRIVACY_NOTICE_NOT_PUBLISHED'), notice(null)]);
    await userEvent.click(await toggle(PURPOSE));
    await userEvent.click(await screen.findByTestId(instituteConsent.grantConfirm));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('has not published its privacy notice'),
      ),
    );
    expect(screen.queryByTestId(instituteConsent.grantDialog)).not.toBeInTheDocument();
    expect(screen.getByTestId(instituteConsent.noticeMissing)).toBeInTheDocument();
  });
});
