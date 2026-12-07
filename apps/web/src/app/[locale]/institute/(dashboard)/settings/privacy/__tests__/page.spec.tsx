import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GraphQLError } from 'graphql';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';
import PrivacyNoticePage from '../page';
import {
  ACTIVE_PRIVACY_NOTICE,
  type ActivePrivacyNotice,
  PRIVACY_NOTICES,
  type PrivacyNoticeVersion,
  PUBLISH_PRIVACY_NOTICE,
} from '../privacy-notice-queries';

// The other cards of the page have their own spec (concerns.spec.tsx).
vi.mock('../contact-card', () => ({ ContactCard: () => <p>contact</p> }));
vi.mock('../my-concerns-card', () => ({ MyConcernsCard: () => null }));
vi.mock('../concerns-raised-card', () => ({ ConcernsRaisedCard: () => <p>concerns raised</p> }));
vi.mock('../data-retention-card', () => ({ DataRetentionCard: () => <p>retention</p> }));
vi.mock('../my-erasure-card', () => ({ MyErasureCard: () => <p>my erasure</p> }));
vi.mock('../erasure-requests-card', () => ({ ErasureRequestsCard: () => <p>erasure requests</p> }));
vi.mock('../erasure-setup-card', () => ({ ErasureSetupCard: () => <p>erasure setup</p> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { institutePrivacy } = testIds;
const EN = 'English text of the notice. '.repeat(12).trim();
const HI = 'हिंदी नोटिस का टेक्स्ट। '.repeat(12).trim();

const notice = (texts: ActivePrivacyNotice['texts'], version = 3): ActivePrivacyNotice => ({
  __typename: 'ActivePrivacyNoticeModel',
  version,
  publishedAt: '2026-11-20T06:00:00.000Z',
  texts,
});
const text = (language: string, content: string) => ({
  __typename: 'PrivacyNoticeTextModel' as const,
  id: `notice-${language}`,
  language,
  content,
});
const history = (rows: Partial<PrivacyNoticeVersion>[]) => ({
  request: { query: PRIVACY_NOTICES },
  result: {
    data: {
      privacyNotices: rows.map((row) => ({
        __typename: 'PrivacyNoticeVersionModel',
        version: 3,
        isActive: true,
        publishedAt: '2026-11-20T06:00:00.000Z',
        languages: ['en'],
        consentCount: 0,
        guardianCount: 0,
        ...row,
      })),
    },
  },
  maxUsageCount: Number.POSITIVE_INFINITY,
});
const active = (value: ActivePrivacyNotice | null) => ({
  request: { query: ACTIVE_PRIVACY_NOTICE },
  result: { data: { activePrivacyNotice: value } },
  maxUsageCount: Number.POSITIVE_INFINITY,
});
const STAFF_CARDS = ['erasure requests', 'erasure setup'];
const TEACHER = [{ action: 'read' as const, subject: 'Student' as const }];

beforeEach(() => vi.clearAllMocks());

describe('privacy notice page', () => {
  it.each([
    ['a teacher', TEACHER, false],
    ['a principal', [{ action: 'manage' as const, subject: 'Grievance' as const }], true],
  ])(
    'shows the concerns raised to %s only with the ability',
    async (_role, abilityRules, shown) => {
      renderWithProviders(<PrivacyNoticePage />, { abilityRules, apolloMocks: [active(null)] });
      expect(await screen.findByText('contact')).toBeInTheDocument();
      expect(screen.queryAllByText('concerns raised')).toHaveLength(shown ? 1 : 0);
    },
  );

  it.each([
    ['a teacher', TEACHER, false],
    ['an admin', [{ action: 'update_config' as const, subject: 'Institute' as const }], true],
  ])(
    'shows the retention periods to %s only with the ability',
    async (_role, abilityRules, shown) => {
      renderWithProviders(<PrivacyNoticePage />, { abilityRules, apolloMocks: [active(null)] });
      expect(await screen.findByText('contact')).toBeInTheDocument();
      expect(screen.queryAllByText('retention')).toHaveLength(shown ? 1 : 0);
    },
  );

  it.each([
    ['a teacher', TEACHER, []],
    ['a clerk', [{ action: 'read' as const, subject: 'DataErasureRequest' as const }], STAFF_CARDS],
    [
      'a guardian',
      [
        {
          action: 'read' as const,
          subject: 'DataErasureRequest' as const,
          conditions: { studentProfileId: { $in: ['s1'] } },
        },
      ],
      ['my erasure'],
    ],
  ])('shows %s the erasure cards of their side only', async (_role, abilityRules, shown) => {
    renderWithProviders(<PrivacyNoticePage />, { abilityRules, apolloMocks: [active(null)] });
    expect(await screen.findByText('contact')).toBeInTheDocument();
    const visible = ['my erasure', ...STAFF_CARDS].filter((name) => screen.queryByText(name));
    expect(visible).toEqual(shown);
  });

  it('keeps the contact and the concerns when the notice cannot be loaded', async () => {
    renderWithProviders(<PrivacyNoticePage />, {
      abilityRules: TEACHER,
      apolloMocks: [{ request: { query: ACTIVE_PRIVACY_NOTICE }, error: new Error('offline') }],
    });
    expect(await screen.findByTestId(institutePrivacy.loadError)).toBeInTheDocument();
    expect(screen.getByText('contact')).toBeInTheDocument();
  });

  it('shows a teacher the notice in their language, with no publishing and no history', async () => {
    renderWithProviders(<PrivacyNoticePage />, {
      locale: 'hi',
      abilityRules: TEACHER,
      apolloMocks: [active(notice([text('en', EN), text('hi', HI)]))],
    });
    expect(await screen.findByTestId(institutePrivacy.currentText)).toHaveTextContent(HI);
    expect(screen.queryByTestId(institutePrivacy.newVersionBtn)).not.toBeInTheDocument();
    expect(screen.queryByTestId(institutePrivacy.history)).not.toBeInTheDocument();
  });

  it('shows the English text, marked as such, when there is no Hindi one', async () => {
    renderWithProviders(<PrivacyNoticePage />, {
      locale: 'hi',
      abilityRules: TEACHER,
      apolloMocks: [active(notice([text('en', EN)]))],
    });
    expect(await screen.findByTestId(institutePrivacy.currentText)).toHaveTextContent(EN);
    expect(screen.getByTestId(institutePrivacy.current)).toHaveTextContent('अंग्रेज़ी में');
  });

  it('shows markup in the notice as text', async () => {
    renderWithProviders(<PrivacyNoticePage />, {
      abilityRules: TEACHER,
      apolloMocks: [active(notice([text('en', '<img src=x onerror=alert(1)> <b>bold</b>')]))],
    });
    const body = await screen.findByTestId(institutePrivacy.currentText);
    expect(body).toHaveTextContent('<img src=x onerror=alert(1)> <b>bold</b>');
    expect(body.children).toHaveLength(0);
  });

  it('tells a reader whom to ask, and a publisher what to do, when nothing is published', async () => {
    const reader = renderWithProviders(<PrivacyNoticePage />, {
      abilityRules: TEACHER,
      apolloMocks: [active(null)],
    });
    expect(await screen.findByTestId(institutePrivacy.empty)).toHaveTextContent(
      'Ask the institute office',
    );
    expect(screen.queryByTestId(institutePrivacy.newVersionBtn)).not.toBeInTheDocument();
    reader.unmount();

    renderWithProviders(<PrivacyNoticePage />, { apolloMocks: [active(null), history([])] });
    expect(await screen.findByTestId(institutePrivacy.empty)).toHaveTextContent(
      'Guardians cannot give consent until you publish one.',
    );
    await userEvent.click(screen.getByTestId(institutePrivacy.newVersionBtn));
    await userEvent.click(screen.getByTestId(institutePrivacy.outlineBtn('en')));
    expect(screen.getByTestId(institutePrivacy.englishInput)).toHaveValue(
      'What we collect\n\nWhy we collect it\n\nWho sees it\n\nHow long we keep it\n\nYour rights\n\nWhom to contact',
    );
  });

  it('lists the history and labels the version from before notices', async () => {
    renderWithProviders(<PrivacyNoticePage />, {
      apolloMocks: [
        active(notice([text('en', EN)], 1)),
        history([
          { version: 1, languages: ['en', 'hi'], consentCount: 7 },
          { version: 0, isActive: false, publishedAt: null, consentCount: 2 },
        ]),
      ],
    });
    const current = within(await screen.findByTestId(institutePrivacy.historyRow(1)));
    expect(current.getByText('In force')).toBeInTheDocument();
    expect(current.getByText('English, हिंदी')).toBeInTheDocument();
    expect(current.getByText('7')).toBeInTheDocument();
    const old = within(screen.getByTestId(institutePrivacy.historyRow(0)));
    expect(old.getByText('Before notices')).toBeInTheDocument();
    expect(old.queryByText('In force')).not.toBeInTheDocument();
  });

  async function openForm(mocks: Parameters<typeof renderWithProviders>[1]) {
    renderWithProviders(<PrivacyNoticePage />, mocks);
    await userEvent.click(await screen.findByTestId(institutePrivacy.newVersionBtn));
  }

  it('refuses a text that is too short under its own field', async () => {
    await openForm({ apolloMocks: [active(notice([text('en', EN)])), history([{}])] });
    const english = screen.getByTestId(institutePrivacy.englishInput);
    await userEvent.clear(english);
    await userEvent.type(english, 'Too short');
    await userEvent.type(screen.getByTestId(institutePrivacy.hindiInput), 'छोटा');
    await userEvent.click(screen.getByTestId(institutePrivacy.reviewBtn));
    expect(await screen.findByTestId(institutePrivacy.englishError)).toHaveTextContent(
      'Write at least 200 characters.',
    );
    expect(screen.getByTestId(institutePrivacy.hindiError)).toBeInTheDocument();
    expect(screen.queryByTestId(institutePrivacy.reviewDialog)).not.toBeInTheDocument();
  });

  const publishMock = (result: object) => ({
    request: {
      query: PUBLISH_PRIVACY_NOTICE,
      variables: { input: { texts: [{ language: 'en', content: EN }] } },
    },
    ...result,
  });

  it('shows what is replaced and publishes after the confirm step', async () => {
    await openForm({
      apolloMocks: [
        active(notice([text('en', EN)])),
        history([{ guardianCount: 4 }]),
        publishMock({
          result: {
            data: {
              publishPrivacyNotice: { __typename: 'ActivePrivacyNoticeModel', version: 4 },
            },
          },
        }),
      ],
    });
    await userEvent.click(screen.getByTestId(institutePrivacy.reviewBtn));
    const dialog = await screen.findByTestId(institutePrivacy.reviewDialog);
    expect(dialog).toHaveTextContent('4 guardians have given consent under it');
    expect(dialog).toHaveTextContent(EN);
    await userEvent.click(screen.getByTestId(institutePrivacy.publishBtn));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Privacy notice published'));
    expect(screen.queryByTestId(institutePrivacy.form)).not.toBeInTheDocument();
  });

  it('counts the guardians when the review opens, not when the page did', async () => {
    const [before, after] = [history([{ guardianCount: 0 }]), history([{ guardianCount: 1 }])];
    renderWithProviders(<PrivacyNoticePage />, {
      apolloMocks: [active(notice([text('en', EN)])), { ...before, maxUsageCount: 1 }, after],
    });
    // A refetch joins a first request that is still under way.
    await screen.findByTestId(institutePrivacy.historyRow(3));
    await userEvent.click(screen.getByTestId(institutePrivacy.newVersionBtn));
    await userEvent.click(screen.getByTestId(institutePrivacy.reviewBtn));
    await waitFor(() =>
      expect(screen.getByTestId(institutePrivacy.reviewDialog)).toHaveTextContent(
        '1 guardian has given consent under it',
      ),
    );
  });

  it.each([
    ['PRIVACY_NOTICE_INVALID', 'A text is too short, too long'],
    ['FORBIDDEN', 'permission'],
  ])('keeps the text and shows the copy for %s in the form', async (code, copy) => {
    await openForm({
      apolloMocks: [
        active(notice([text('en', EN)])),
        history([{}]),
        publishMock({
          result: { errors: [new GraphQLError('server text', { extensions: { code } })] },
        }),
      ],
    });
    await userEvent.click(screen.getByTestId(institutePrivacy.reviewBtn));
    await userEvent.click(await screen.findByTestId(institutePrivacy.publishBtn));
    expect(await screen.findByText('The notice was not published')).toBeInTheDocument();
    expect(screen.getByTestId(institutePrivacy.form)).toHaveTextContent(new RegExp(copy, 'i'));
    expect(screen.queryByText('server text')).not.toBeInTheDocument();
    expect(screen.getByTestId(institutePrivacy.englishInput)).toHaveValue(EN);
    expect(toast.error).not.toHaveBeenCalled();
  });
});
