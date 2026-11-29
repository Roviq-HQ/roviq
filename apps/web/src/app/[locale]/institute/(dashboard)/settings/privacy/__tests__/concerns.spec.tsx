import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  type RenderWithProvidersOptions,
  renderWithProviders,
} from '@web/__test-utils__/render-with-providers';
import { GraphQLError } from 'graphql';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import type { ReactElement } from 'react';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConcernsRaisedCard } from '../concerns-raised-card';
import { ContactCard } from '../contact-card';
import { MyConcernsCard } from '../my-concerns-card';
import {
  CONCERN_MY_PROFILE,
  CONCERN_PAGE_SIZE,
  type Concern,
  GRIEVANCE,
  GRIEVANCES,
  MY_GRIEVANCES,
  type MyConcern,
  PRIVACY_CONTACT,
  RAISE_GRIEVANCE,
  RESOLVE_GRIEVANCE,
  START_GRIEVANCE,
  UPDATE_PRIVACY_CONTACT,
} from '../privacy-concern-queries';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const auth = vi.hoisted(() => ({ isImpersonated: false }));
vi.mock('@roviq/auth', () => ({ useAuth: () => auth }));

const { institutePrivacy } = testIds;
const ALWAYS = { maxUsageCount: Number.POSITIVE_INFINITY };
const TEXT = 'Please correct the date of birth.';
const TEACHER = [{ action: 'read' as const, subject: 'Student' as const }];
const PRINCIPAL = [{ action: 'manage' as const, subject: 'Grievance' as const }];

const renderCard = (ui: ReactElement, options: RenderWithProvidersOptions, search = '') =>
  renderWithProviders(<NuqsTestingAdapter searchParams={search}>{ui}</NuqsTestingAdapter>, options);

const person = (firstName: string) => ({
  __typename: 'GrievancePerson' as const,
  firstName: { en: firstName },
  lastName: null,
  admissionNumber: null,
});
const mine = (row: Partial<MyConcern> = {}): MyConcern => ({
  __typename: 'MyGrievance',
  id: 'g1',
  grievanceNumber: 'GRV-000001',
  category: 'CORRECTION',
  description: TEXT,
  status: 'OPEN',
  raisedAt: '2026-11-20T06:00:00.000Z',
  dueAt: '2027-02-18T06:00:00.000Z',
  overdue: false,
  response: null,
  resolvedAt: null,
  student: null,
  studentNoLongerLinked: false,
  ...row,
});
const { studentNoLongerLinked: _mineOnly, ...shared } = mine();
const concern = (row: Partial<Concern> = {}): Concern => ({
  ...shared,
  __typename: 'Grievance',
  raisedBy: person('Sunita'),
  resolvedBy: null,
  ...row,
});
const myMock = (rows: MyConcern[], extra: object = ALWAYS) => ({
  request: { query: MY_GRIEVANCES },
  result: { data: { myGrievances: rows } },
  ...extra,
});
const listMock = (rows: Concern[], filter: object = {}, extra: object = ALWAYS) => ({
  request: { query: GRIEVANCES, variables: { filter, first: CONCERN_PAGE_SIZE } },
  result: {
    data: {
      grievances: {
        __typename: 'GrievanceConnection',
        edges: rows.map((node) => ({ __typename: 'GrievanceEdge', cursor: node.id, node })),
        pageInfo: { __typename: 'PageInfo', hasNextPage: false, endCursor: null },
        totalCount: rows.length,
      },
    },
  },
  ...extra,
});
const oneMock = (row: Concern, extra: object = ALWAYS) => ({
  request: { query: GRIEVANCE, variables: { id: row.id } },
  result: { data: { grievance: row } },
  ...extra,
});
const refused = (code: string) => ({
  result: { errors: [new GraphQLError('server text', { extensions: { code } })] },
});

beforeEach(() => {
  vi.clearAllMocks();
  auth.isImpersonated = false;
});

describe('contact card', () => {
  const contact = (value: object | null, extra: object = ALWAYS) => ({
    request: { query: PRIVACY_CONTACT },
    result: { data: { privacyContact: value && { __typename: 'PrivacyContact', ...value } } },
    ...extra,
  });

  it('shows the contact to a member without a way to change it', async () => {
    renderCard(<ContactCard />, {
      abilityRules: TEACHER,
      apolloMocks: [contact({ name: 'Asha Rao', email: 'privacy@x.test', phone: null })],
    });
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByText('privacy@x.test')).toBeInTheDocument();
    expect(screen.queryByTestId(institutePrivacy.contactEditBtn)).not.toBeInTheDocument();
  });

  it('refuses a contact nobody can reach, then saves a valid one', async () => {
    renderCard(<ContactCard />, {
      apolloMocks: [
        contact(null, { maxUsageCount: 1 }),
        {
          request: {
            query: UPDATE_PRIVACY_CONTACT,
            variables: { input: { name: 'Asha', email: '', phone: '+91 98765 43210' } },
          },
          result: {
            data: {
              updatePrivacyContact: {
                __typename: 'PrivacyContact',
                name: 'Asha',
                email: null,
                phone: '+91 98765 43210',
              },
            },
          },
        },
        contact({ name: 'Asha', email: null, phone: '+91 98765 43210' }),
      ],
    });
    expect(await screen.findByTestId(institutePrivacy.contactEmpty)).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(institutePrivacy.contactEditBtn));
    await userEvent.type(screen.getByTestId(institutePrivacy.contactNameInput), 'A');
    await userEvent.type(screen.getByTestId(institutePrivacy.contactPhoneInput), 'call me');
    await userEvent.click(screen.getByTestId(institutePrivacy.contactSaveBtn));
    expect(await screen.findByTestId(institutePrivacy.contactNameError)).toHaveTextContent(
      '2 to 120 characters',
    );
    expect(screen.getByTestId(institutePrivacy.contactPhoneError)).toHaveTextContent(
      'not a phone number',
    );

    await userEvent.type(screen.getByTestId(institutePrivacy.contactNameInput), 'sha');
    await userEvent.clear(screen.getByTestId(institutePrivacy.contactPhoneInput));
    await userEvent.click(screen.getByTestId(institutePrivacy.contactSaveBtn));
    expect(await screen.findByTestId(institutePrivacy.contactEmailError)).toHaveTextContent(
      'Give an e-mail or a phone number.',
    );
    await userEvent.type(screen.getByTestId(institutePrivacy.contactPhoneInput), '+91 98765 43210');
    await userEvent.click(screen.getByTestId(institutePrivacy.contactSaveBtn));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Contact saved'));
    expect(await screen.findByText('+91 98765 43210')).toBeInTheDocument();
  });

  it('keeps the form and shows the copy when the server refuses', async () => {
    renderCard(<ContactCard />, {
      apolloMocks: [
        contact({ name: 'Asha', email: 'a@x.test', phone: null }),
        {
          request: {
            query: UPDATE_PRIVACY_CONTACT,
            variables: { input: { name: 'Asha', email: 'a@x.test', phone: '' } },
          },
          ...refused('PRIVACY_CONTACT_INVALID'),
        },
      ],
    });
    await userEvent.click(await screen.findByTestId(institutePrivacy.contactEditBtn));
    await userEvent.click(screen.getByTestId(institutePrivacy.contactSaveBtn));
    expect(await screen.findByTestId(testIds.form.submitError)).toHaveTextContent(
      'The name, the e-mail or the phone number is not valid.',
    );
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('my concerns card', () => {
  const profile = {
    request: { query: CONCERN_MY_PROFILE },
    result: {
      data: {
        myProfile: {
          __typename: 'MyGuardianProfile',
          type: 'guardian',
          children: [
            {
              __typename: 'LinkedChild',
              studentProfileId: 'child-1',
              firstName: { en: 'Aarav' },
              lastName: null,
            },
          ],
        },
      },
    },
    ...ALWAYS,
  };
  const raiseMock = (result: object) => ({
    request: {
      query: RAISE_GRIEVANCE,
      variables: {
        input: { category: 'CORRECTION', grievanceText: TEXT, studentProfileId: 'child-1' },
      },
    },
    ...result,
  });
  async function choose(testId: string, option: string) {
    await userEvent.click(screen.getByTestId(testId));
    await userEvent.click(await screen.findByRole('option', { name: option }));
  }

  it('shows what was written and the answer as text', async () => {
    renderCard(<MyConcernsCard />, {
      apolloMocks: [
        myMock([
          mine({
            description: '<img src=x onerror=alert(1)>',
            status: 'RESOLVED',
            response: '<b>Done</b>',
            resolvedAt: '2026-11-21T06:00:00.000Z',
            student: person('Aarav'),
          }),
        ]),
      ],
    });
    const item = await screen.findByTestId(institutePrivacy.myConcern('g1'));
    expect(item).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(item).toHaveTextContent('<b>Done</b>');
    expect(item.querySelector('img, b')).toBeNull();
    expect(item).toHaveTextContent('About Aarav');
    expect(item).toHaveTextContent('Answer of 21/11/2026');
    expect(item).not.toHaveTextContent('Answer due by');
  });

  it.each([
    ['en', 'About a child no longer linked to you'],
    ['hi', 'जो अब आपसे जुड़ा नहीं है'],
  ] as const)('says a concern is about a child no longer linked (%s)', async (locale, copy) => {
    renderCard(<MyConcernsCard />, {
      locale,
      apolloMocks: [myMock([mine({ studentNoLongerLinked: true })])],
    });
    expect(await screen.findByTestId(institutePrivacy.myConcern('g1'))).toHaveTextContent(copy);
  });

  it('raises a concern about a child after refusing an incomplete one', async () => {
    renderCard(<MyConcernsCard />, {
      apolloMocks: [
        myMock([], { maxUsageCount: 1 }),
        profile,
        raiseMock({
          result: {
            data: {
              raiseGrievance: {
                __typename: 'MyGrievance',
                id: 'g1',
                grievanceNumber: 'GRV-000001',
              },
            },
          },
        }),
        myMock([mine()]),
      ],
    });
    await userEvent.click(await screen.findByTestId(institutePrivacy.raiseBtn));
    await userEvent.type(screen.getByTestId(institutePrivacy.raiseDescription), 'Too short');
    await userEvent.click(screen.getByTestId(institutePrivacy.raiseSubmitBtn));
    expect(await screen.findByTestId(institutePrivacy.raiseDescriptionError)).toHaveTextContent(
      'Write at least 20 characters.',
    );
    expect(screen.getByText('Choose what it is about.')).toBeInTheDocument();

    await choose(institutePrivacy.raiseCategory, 'Correct my data');
    await choose(institutePrivacy.raiseChild, 'Aarav');
    const description = screen.getByTestId(institutePrivacy.raiseDescription);
    await userEvent.clear(description);
    await userEvent.type(description, `  ${TEXT}  `);
    await userEvent.click(screen.getByTestId(institutePrivacy.raiseSubmitBtn));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Concern GRV-000001 sent to the institute'),
    );
    expect(await screen.findByTestId(institutePrivacy.myConcern('g1'))).toBeInTheDocument();
    expect(screen.queryByTestId(institutePrivacy.raiseForm)).not.toBeInTheDocument();
  });

  it.each([
    ['GRIEVANCE_LIMIT_REACHED', '5 concerns without an answer'],
    ['STUDENT_NOT_FOUND', 'tudent'],
  ])('keeps the text and shows the copy for %s in the form', async (code, copy) => {
    renderCard(<MyConcernsCard />, {
      apolloMocks: [myMock([]), profile, raiseMock(refused(code))],
    });
    await userEvent.click(await screen.findByTestId(institutePrivacy.raiseBtn));
    await choose(institutePrivacy.raiseCategory, 'Correct my data');
    await screen.findByTestId(institutePrivacy.raiseChild);
    await choose(institutePrivacy.raiseChild, 'Aarav');
    await userEvent.type(screen.getByTestId(institutePrivacy.raiseDescription), TEXT);
    await userEvent.click(screen.getByTestId(institutePrivacy.raiseSubmitBtn));
    const error = await screen.findByTestId(testIds.form.submitError);
    expect(error).toHaveTextContent(copy);
    expect(error).not.toHaveTextContent('server text');
    expect(screen.getByTestId(institutePrivacy.raiseDescription)).toHaveValue(TEXT);
  });

  it('offers no form at the limit, where an answered one does not count', async () => {
    const rows = [1, 2, 3, 4, 5].map((n) => mine({ id: `g${n}` }));
    const { unmount } = renderCard(<MyConcernsCard />, { apolloMocks: [myMock(rows)] });
    expect(await screen.findByTestId(institutePrivacy.concernLimit)).toHaveTextContent('5');
    expect(screen.queryByTestId(institutePrivacy.raiseBtn)).not.toBeInTheDocument();
    unmount();
    renderCard(<MyConcernsCard />, {
      apolloMocks: [myMock([{ ...rows[0], status: 'RESOLVED' }, ...rows.slice(1)])],
    });
    expect(await screen.findByTestId(institutePrivacy.raiseBtn)).toBeInTheDocument();
  });

  it('asks for nothing and offers nothing in an impersonation session', async () => {
    auth.isImpersonated = true;
    renderCard(<MyConcernsCard />, { apolloMocks: [] });
    expect(await screen.findByTestId(institutePrivacy.myConcernsImpersonated)).toBeInTheDocument();
    expect(screen.queryByTestId(institutePrivacy.raiseBtn)).not.toBeInTheDocument();
  });

  it('shows a failed load with a retry', async () => {
    renderCard(<MyConcernsCard />, {
      locale: 'hi',
      apolloMocks: [
        { request: { query: MY_GRIEVANCES }, error: new Error('offline'), maxUsageCount: 1 },
        myMock([mine()]),
      ],
    });
    const error = await screen.findByTestId(institutePrivacy.myConcernsError);
    await userEvent.click(within(error).getByRole('button'));
    expect(await screen.findByTestId(institutePrivacy.myConcern('g1'))).toHaveTextContent('नई');
  });
});

describe('concerns raised card', () => {
  const open = async (id = 'g1') =>
    userEvent.click(await screen.findByTestId(institutePrivacy.concernOpenBtn(id)));

  it('lists the concerns with an overdue badge and reads the filter from the URL', async () => {
    renderCard(
      <ConcernsRaisedCard />,
      {
        abilityRules: PRINCIPAL,
        apolloMocks: [listMock([concern({ overdue: true })], { overdue: true })],
      },
      '?concerns=OVERDUE',
    );
    expect(await screen.findByTestId(institutePrivacy.concernOpenBtn('g1'))).toHaveTextContent(
      'GRV-000001',
    );
    expect(screen.getAllByTestId(institutePrivacy.overdueBadge).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Sunita').length).toBeGreaterThan(0);
  });

  it('starts and answers a concern', async () => {
    const answered = concern({
      status: 'RESOLVED',
      response: 'Corrected.',
      resolvedAt: '2026-11-21T06:00:00.000Z',
      resolvedBy: person('Pooja'),
    });
    renderCard(<ConcernsRaisedCard />, {
      abilityRules: PRINCIPAL,
      apolloMocks: [
        listMock([concern()], {}, { maxUsageCount: 1 }),
        oneMock(concern(), { maxUsageCount: 1 }),
        {
          request: { query: START_GRIEVANCE, variables: { id: 'g1' } },
          result: {
            data: { startGrievance: { __typename: 'Grievance', id: 'g1', status: 'IN_PROGRESS' } },
          },
        },
        listMock([concern({ status: 'IN_PROGRESS' })], {}, { maxUsageCount: 1 }),
        {
          request: {
            query: RESOLVE_GRIEVANCE,
            variables: { id: 'g1', input: { grievanceAnswerText: 'Corrected.' } },
          },
          result: {
            data: {
              resolveGrievance: {
                __typename: 'Grievance',
                id: 'g1',
                status: 'RESOLVED',
                response: 'Corrected.',
                resolvedAt: '2026-11-21T06:00:00.000Z',
                overdue: false,
                resolvedBy: person('Pooja'),
              },
            },
          },
        },
        listMock([answered]),
      ],
    });
    await open();
    await within(await screen.findByTestId(institutePrivacy.concernSheet)).findByText(TEXT);
    await userEvent.click(screen.getByTestId(institutePrivacy.concernStartBtn));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Marked as in progress'));
    await waitFor(() =>
      expect(screen.queryByTestId(institutePrivacy.concernStartBtn)).not.toBeInTheDocument(),
    );

    await userEvent.click(screen.getByTestId(institutePrivacy.concernResolveBtn));
    expect(await screen.findByTestId(institutePrivacy.concernResponseError)).toHaveTextContent(
      'Write an answer.',
    );
    await userEvent.type(screen.getByTestId(institutePrivacy.concernResponse), ' Corrected. ');
    await userEvent.click(screen.getByTestId(institutePrivacy.concernResolveBtn));
    expect(await screen.findByTestId(institutePrivacy.concernAnswer)).toHaveTextContent(
      'Answer of 21/11/2026 · Pooja',
    );
    expect(screen.queryByTestId(institutePrivacy.concernResponse)).not.toBeInTheDocument();
  });

  it('keeps the concern open when a step moves it out of the filter', async () => {
    renderCard(
      <ConcernsRaisedCard />,
      {
        abilityRules: PRINCIPAL,
        apolloMocks: [
          listMock([concern()], { status: 'OPEN' }, { maxUsageCount: 1 }),
          oneMock(concern(), { maxUsageCount: 1 }),
          {
            request: { query: START_GRIEVANCE, variables: { id: 'g1' } },
            result: {
              data: {
                startGrievance: { __typename: 'Grievance', id: 'g1', status: 'IN_PROGRESS' },
              },
            },
          },
          listMock([], { status: 'OPEN' }),
        ],
      },
      '?concerns=OPEN',
    );
    await open();
    await userEvent.type(await screen.findByTestId(institutePrivacy.concernResponse), 'A draft');
    await userEvent.click(screen.getByTestId(institutePrivacy.concernStartBtn));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Marked as in progress'));
    expect(await screen.findByTestId(institutePrivacy.concernsEmpty)).toBeInTheDocument();
    expect(screen.getByTestId(institutePrivacy.concernSheet)).toHaveTextContent('In progress');
    expect(screen.getByTestId(institutePrivacy.concernResponse)).toHaveValue('A draft');
  });

  it('keeps the answer in the form when another answer came first', async () => {
    renderCard(<ConcernsRaisedCard />, {
      abilityRules: PRINCIPAL,
      apolloMocks: [
        listMock([concern()]),
        oneMock(concern()),
        {
          request: {
            query: RESOLVE_GRIEVANCE,
            variables: { id: 'g1', input: { grievanceAnswerText: 'Corrected.' } },
          },
          ...refused('INVALID_STATE_TRANSITION'),
        },
      ],
    });
    await open();
    await userEvent.type(await screen.findByTestId(institutePrivacy.concernResponse), 'Corrected.');
    await userEvent.click(screen.getByTestId(institutePrivacy.concernResolveBtn));
    expect(await screen.findByTestId(testIds.form.submitError)).toHaveTextContent(
      'already been started or answered',
    );
    expect(screen.getByTestId(institutePrivacy.concernResponse)).toHaveValue('Corrected.');
  });

  it('offers no answer to a role that may only read', async () => {
    renderCard(<ConcernsRaisedCard />, {
      abilityRules: [{ action: 'read', subject: 'Grievance' }],
      apolloMocks: [listMock([concern()]), oneMock(concern())],
    });
    await open();
    await within(await screen.findByTestId(institutePrivacy.concernSheet)).findByText(TEXT);
    expect(screen.queryByTestId(institutePrivacy.concernResponse)).not.toBeInTheDocument();
    expect(screen.queryByTestId(institutePrivacy.concernStartBtn)).not.toBeInTheDocument();
  });

  it('asks for nothing and lists nothing in an impersonation session', async () => {
    auth.isImpersonated = true;
    renderCard(<ConcernsRaisedCard />, { abilityRules: PRINCIPAL, apolloMocks: [] });
    expect(await screen.findByTestId(institutePrivacy.concernsImpersonated)).toHaveTextContent(
      'not shown while you view as someone else',
    );
    expect(screen.queryByTestId(institutePrivacy.concernFilter)).not.toBeInTheDocument();
    expect(screen.queryByTestId(institutePrivacy.concernsError)).not.toBeInTheDocument();
  });

  it('shows an empty list', async () => {
    renderCard(<ConcernsRaisedCard />, {
      abilityRules: PRINCIPAL,
      apolloMocks: [listMock([])],
    });
    expect(await screen.findByTestId(institutePrivacy.concernsEmpty)).toHaveTextContent(
      'Nobody has raised a concern',
    );
  });
});
