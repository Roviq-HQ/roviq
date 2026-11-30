import { InMemoryCache } from '@apollo/client';
import { MockedProvider } from '@apollo/client/testing/react';
import { relayStylePagination } from '@apollo/client/utilities';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { GraphQLError } from 'graphql';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APPROVE_DATA_ERASURE,
  DATA_ERASURE_AVAILABILITY,
  DATA_ERASURE_PREVIEW,
  DATA_ERASURE_REQUEST,
  DATA_ERASURE_REQUESTS,
  ERASURE_PAGE_SIZE,
  type ErasureRequest,
  REJECT_DATA_ERASURE,
  REQUEST_DATA_ERASURE,
  RETRY_DATA_ERASURE,
  WITHDRAW_DATA_ERASURE,
} from '../erasure-queries';
import { ErasureRequestsCard } from '../erasure-requests-card';
import { MyErasureCard } from '../my-erasure-card';
import { CONCERN_MY_PROFILE } from '../privacy-concern-queries';

const auth = vi.hoisted(() => ({ isImpersonated: false }));
vi.mock('@roviq/auth', () => ({ useAuth: () => auth }));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

const ids = testIds.instituteDataErasure;
type ErasureReportRow = NonNullable<ErasureRequest['report']>['items'][number];
const person = (en: string, admissionNumber: string | null = null) => ({
  __typename: 'ErasurePerson' as const,
  firstName: { en },
  lastName: null,
  admissionNumber,
});
const REQUEST: ErasureRequest = {
  __typename: 'DataErasureRequest',
  id: 'r1',
  studentProfileId: 's1',
  channel: 'PORTAL',
  status: 'PENDING',
  note: 'Please <b>erase</b>',
  requestedAt: '2026-11-30T06:00:00.000Z',
  dueAt: '2027-02-28T06:00:00.000Z',
  overdue: false,
  requestedByCaller: false,
  canWithdraw: false,
  isOwnRequest: false,
  requesterStillLinked: true,
  decidedAt: null,
  rejectionReason: null,
  studentState: null,
  policyVersion: null,
  eraseItems: null,
  completedAt: null,
  failureCode: null,
  student: person('Aarav', 'A-101'),
  requestedBy: person('Meera'),
  guardian: null,
  decidedBy: null,
  report: null,
};
const request = (changes: Partial<ErasureRequest> = {}): ErasureRequest => ({
  ...REQUEST,
  ...changes,
});
const list = (rows: ErasureRequest[], filter: object = {}) => ({
  request: { query: DATA_ERASURE_REQUESTS, variables: { filter, first: ERASURE_PAGE_SIZE } },
  result: {
    data: {
      dataErasureRequests: {
        __typename: 'DataErasureRequestConnection',
        edges: rows.map((node) => ({
          __typename: 'DataErasureRequestEdge',
          cursor: node.id,
          node,
        })),
        pageInfo: { __typename: 'PageInfo', hasNextPage: false, endCursor: null },
        totalCount: rows.length,
      },
    },
  },
  maxUsageCount: 5,
});
const one = (row: ErasureRequest) => ({
  request: { query: DATA_ERASURE_REQUEST, variables: { id: row.id } },
  result: { data: { dataErasureRequest: row } },
  maxUsageCount: 5,
});
const availability = (executionEnabled = true) => ({
  request: { query: DATA_ERASURE_AVAILABILITY },
  result: {
    data: {
      dataErasureAvailability: {
        __typename: 'DataErasureAvailability',
        executionEnabled,
        policySet: true,
      },
    },
  },
  maxUsageCount: 5,
});
const previewItem = (
  key: string,
  ticked: boolean,
  erased: number | null,
  kept: number | null,
  reason: string | null,
) => ({
  __typename: 'ErasurePreviewItem',
  key,
  ticked,
  erased,
  kept,
  reason,
});
const preview = (
  policySet = true,
  changes: {
    policyVersion?: number;
    items?: object[];
    maxUsageCount?: number;
  } = {},
) => ({
  request: { query: DATA_ERASURE_PREVIEW, variables: { studentProfileId: 's1' } },
  result: {
    data: {
      dataErasurePreview: {
        __typename: 'ErasurePreview',
        studentState: 'ENROLLED',
        policySet,
        policyVersion: policySet ? (changes.policyVersion ?? 2) : null,
        items:
          changes.items ??
          (policySet
            ? [
                previewItem('PHOTO', true, 2, 1, 'SHARED'),
                previewItem('ADDRESSES', false, 0, 1, 'SETUP'),
              ]
            : []),
      },
    },
  },
  maxUsageCount: changes.maxUsageCount ?? 5,
});
const APPROVAL = { id: 'r1', expectedPolicyVersion: 2, expectedStudentState: 'ENROLLED' };
const runOf = (row: ErasureRequest, run = 'STARTED') => ({
  __typename: 'DataErasureRun',
  run,
  request: row,
});
const refusal = (code: string) => ({
  errors: [new GraphQLError('refused', { extensions: { code } })],
});
const staff = (mocks: object[], options: { rules?: object[]; enabled?: boolean } = {}) =>
  renderWithProviders(
    <NuqsTestingAdapter hasMemory>
      <ErasureRequestsCard />
    </NuqsTestingAdapter>,
    {
      apolloMocks: [availability(options.enabled ?? true), ...mocks] as never[],
      ...(options.rules ? { abilityRules: options.rules as never[] } : {}),
    },
  );
// jsdom shows the table and the cards; the table's button opens the request.
const open = async () => userEvent.click((await screen.findAllByTestId(ids.openBtn('r1')))[0]);
const click = async (id: string) => userEvent.click(await screen.findByTestId(id));

beforeEach(() => {
  auth.isImpersonated = false;
  vi.clearAllMocks();
});

describe('erasure requests of the institute', () => {
  it('lists requests and shows one with its preview and note as text', async () => {
    staff([list([request({ overdue: true })]), one(request()), preview()]);
    expect((await screen.findAllByTestId(ids.overdueBadge)).length).toBeGreaterThan(0);
    await open();
    const sheet = await screen.findByTestId(ids.sheet);
    await waitFor(() => expect(sheet).toHaveTextContent('Aarav'));
    expect(sheet).toHaveTextContent('Please <b>erase</b>');
    expect(await within(sheet).findByTestId(ids.previewRow('PHOTO'))).toHaveTextContent(
      '2 records',
    );
    expect(sheet).toHaveTextContent('Always kept');
  });

  it('approves only with the admission number, and shows the new status without a reload', async () => {
    const approved = request({
      status: 'APPROVED',
      studentState: 'ENROLLED',
      policyVersion: 2,
      eraseItems: ['PHOTO'],
      decidedAt: '2026-11-30T07:00:00.000Z',
      decidedBy: person('Asha'),
    });
    staff([
      // The list is asked again after the approval.
      { ...list([request()]), maxUsageCount: 1 },
      list([approved]),
      one(request()),
      preview(),
      {
        request: { query: APPROVE_DATA_ERASURE, variables: APPROVAL },
        result: { data: { approveDataErasureRequest: runOf(approved) } },
      },
    ]);
    await open();
    await waitFor(() => expect(screen.getByTestId(ids.approveBtn)).toBeEnabled());
    await click(ids.approveBtn);
    const listed = await screen.findByTestId(ids.approveItems);
    expect(listed).toHaveTextContent('2 records · 1 record kept');
    expect(listed).toHaveTextContent('another record of this person');
    expect(listed).not.toHaveTextContent('Addresses');
    await userEvent.type(await screen.findByTestId(ids.approveInput), 'A-102');
    await click(ids.approveConfirmBtn);
    expect(await screen.findByTestId(ids.approveError)).toHaveTextContent('does not match');
    await userEvent.clear(screen.getByTestId(ids.approveInput));
    await userEvent.type(screen.getByTestId(ids.approveInput), 'A-101');
    await click(ids.approveConfirmBtn);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(screen.getByTestId(ids.sheet)).toHaveTextContent('Approved');
    expect(screen.getByTestId(ids.sheet)).toHaveTextContent('setup version 2');
  });

  it.each([
    'ERASURE_POLICY_NOT_SET',
    'ERASURE_NOTHING_TO_ERASE',
    'ERASURE_NOT_AVAILABLE',
    'ERASURE_OWN_REQUEST',
  ])('keeps the refusal %s in the form', async (code) => {
    staff([
      list([request()]),
      one(request()),
      preview(),
      { request: { query: APPROVE_DATA_ERASURE, variables: APPROVAL }, result: refusal(code) },
    ]);
    await open();
    await waitFor(() => expect(screen.getByTestId(ids.approveBtn)).toBeEnabled());
    await click(ids.approveBtn);
    await userEvent.type(await screen.findByTestId(ids.approveInput), 'A-101');
    await click(ids.approveConfirmBtn);
    const dialog = screen.getByTestId(ids.approveDialog);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('not approved');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('loads the list again when it changed meanwhile, and approves that one', async () => {
    const approved = request({
      status: 'APPROVED',
      studentState: 'ENROLLED',
      policyVersion: 3,
      eraseItems: ['ADDRESSES'],
    });
    staff([
      list([request()]),
      one(request()),
      preview(true, { maxUsageCount: 1 }),
      preview(true, { policyVersion: 3, items: [previewItem('ADDRESSES', true, 1, 0, null)] }),
      {
        request: { query: APPROVE_DATA_ERASURE, variables: APPROVAL },
        result: refusal('CONCURRENT_MODIFICATION'),
      },
      {
        request: {
          query: APPROVE_DATA_ERASURE,
          variables: { ...APPROVAL, expectedPolicyVersion: 3 },
        },
        result: { data: { approveDataErasureRequest: runOf(approved, 'NOT_STARTED') } },
      },
    ]);
    await open();
    await waitFor(() => expect(screen.getByTestId(ids.approveBtn)).toBeEnabled());
    await click(ids.approveBtn);
    await userEvent.type(await screen.findByTestId(ids.approveInput), 'A-101');
    await click(ids.approveConfirmBtn);
    const dialog = screen.getByTestId(ids.approveDialog);
    await waitFor(() =>
      expect(screen.getByTestId(ids.approveItems)).toHaveTextContent('Addresses: 1 record'),
    );
    expect(within(dialog).getByRole('alert')).toHaveTextContent('changed since');
    expect(screen.getByTestId(ids.approveInput)).toHaveValue('');
    await userEvent.type(screen.getByTestId(ids.approveInput), 'A-101');
    await click(ids.approveConfirmBtn);
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    // It did not start, so nothing says that it did.
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([
    ['the setup is missing', request(), preview(false), 'Set up what is erased first'],
    [
      'nothing is ticked',
      request(),
      preview(true, { items: [previewItem('PHOTO', false, 0, 1, 'SETUP')] }),
      'Nothing is erased',
    ],
    [
      'it is the approver’s own request',
      request({ isOwnRequest: true }),
      preview(),
      'somebody else has to approve',
    ],
    [
      'a row it erases came without a count',
      request(),
      preview(true, { items: [previewItem('GUARDIAN_DETAILS', true, null, null, null)] }),
      'Could not load',
    ],
    [
      'the preview did not load',
      request(),
      { ...preview(), result: refusal('INTERNAL_ERROR') },
      'Could not load',
    ],
  ])('disables approving with the reason when %s, and leaves rejecting open', async (_label, row, previewMock, text) => {
    staff([list([row]), one(row), previewMock]);
    await open();
    await waitFor(() => expect(screen.getByTestId(ids.approveBlocked)).toHaveTextContent(text));
    expect(screen.getByTestId(ids.approveBtn)).toBeDisabled();
    expect(screen.getByTestId(ids.rejectBtn)).toBeEnabled();
  });

  it('warns when the guardian who asked has no access any more, in the dialog too', async () => {
    const row = request({ requesterStillLinked: false });
    staff([list([row]), one(row), preview()]);
    await open();
    expect(await screen.findByTestId(ids.requesterGone)).toHaveTextContent('no longer has access');
    await waitFor(() => expect(screen.getByTestId(ids.approveBtn)).toBeEnabled());
    await click(ids.approveBtn);
    const dialog = await screen.findByTestId(ids.approveDialog);
    expect(within(dialog).getByTestId(ids.requesterGone)).toBeInTheDocument();
  });

  it.each([
    ['STARTED', 'success', 'Erasing has started again'],
    ['ALREADY_RUNNING', 'info', 'Erasing is already going on. Nothing was started.'],
  ] as const)('offers to start a run again that is in progress: %s', async (run, kind, text) => {
    const going = request({
      status: 'IN_PROGRESS',
      studentState: 'LEFT',
      policyVersion: 1,
      eraseItems: ['PHOTO'],
    });
    staff([
      list([going]),
      one(going),
      {
        request: { query: RETRY_DATA_ERASURE, variables: { id: 'r1' } },
        result: { data: { retryDataErasureRequest: runOf(going, run) } },
      },
    ]);
    await open();
    expect(await screen.findByTestId(ids.retryBtn)).toHaveTextContent('Start again');
    await click(ids.retryBtn);
    await waitFor(() => expect(toast[kind]).toHaveBeenCalledWith(text));
  });

  it('shows what a run that stopped has done so far', async () => {
    const failed = request({
      status: 'FAILED',
      failureCode: 'ERASE_FAILED',
      studentState: 'LEFT',
      policyVersion: 1,
      eraseItems: ['PHOTO', 'ADDRESSES'],
      report: {
        __typename: 'ErasureReport',
        filesRemoved: 0,
        filesKept: 0,
        items: [
          { __typename: 'ErasureReportItem', key: 'PHOTO', erased: 2, kept: 0, reason: null },
        ],
      },
    });
    staff([list([failed]), one(failed)]);
    await open();
    const report = await screen.findByTestId(ids.report);
    expect(report).toHaveTextContent('Done so far');
    expect(report).toHaveTextContent('2 records erased');
    expect(report).toHaveTextContent('No file removed yet');
  });

  it('rejects with a reason of a fitting length', async () => {
    const reason = 'The register must be kept.';
    staff([
      list([request()]),
      one(request()),
      preview(),
      {
        request: {
          query: REJECT_DATA_ERASURE,
          variables: { id: 'r1', input: { erasureRejectionText: reason } },
        },
        result: {
          data: {
            rejectDataErasureRequest: request({ status: 'REJECTED', rejectionReason: reason }),
          },
        },
      },
    ]);
    await open();
    await click(ids.rejectBtn);
    await userEvent.type(await screen.findByTestId(ids.rejectReason), 'No');
    await click(ids.rejectConfirmBtn);
    expect(await screen.findByTestId(ids.rejectReasonError)).toHaveTextContent('at least 10');
    await userEvent.clear(screen.getByTestId(ids.rejectReason));
    await userEvent.type(screen.getByTestId(ids.rejectReason), reason);
    await click(ids.rejectConfirmBtn);
    await waitFor(() => expect(screen.getByTestId(ids.sheet)).toHaveTextContent(reason));
  });

  it('disables approving and says why while erasing is off, and leaves rejecting open', async () => {
    staff([list([request()]), one(request()), preview()], { enabled: false });
    expect(await screen.findByTestId(ids.listOffNotice)).toHaveTextContent('not switched on yet');
    await open();
    expect(await screen.findByTestId(ids.approveBtn)).toBeDisabled();
    expect(screen.getByTestId(ids.rejectBtn)).toBeEnabled();
  });

  it('offers a clerk no decision', async () => {
    staff([list([request()]), one(request()), preview()], {
      rules: [
        { action: 'read', subject: 'DataErasureRequest' },
        { action: 'create', subject: 'DataErasureRequest' },
      ],
    });
    await open();
    await screen.findByTestId(ids.preview);
    expect(screen.queryByTestId(ids.approveBtn)).not.toBeInTheDocument();
    expect(screen.queryByTestId(ids.rejectBtn)).not.toBeInTheDocument();
    expect(screen.getByTestId(ids.recordBtn)).toBeInTheDocument();
  });

  it('offers no write while viewing as someone else', async () => {
    auth.isImpersonated = true;
    staff([list([request({ canWithdraw: true })]), one(request({ canWithdraw: true })), preview()]);
    await open();
    expect(await screen.findByTestId(ids.impersonated)).toBeInTheDocument();
    for (const id of [ids.approveBtn, ids.rejectBtn, ids.recordBtn, ids.withdrawBtn('r1')]) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument();
    }
  });

  it.each([
    ['EXECUTION_OFF', 'switched off on the server'],
    ['SOMETHING_NEW', 'The run stopped'],
  ])('explains a run that stopped with %s and offers to run it again', async (failureCode, text) => {
    const failed = request({
      status: 'FAILED',
      failureCode,
      studentState: 'LEFT',
      policyVersion: 1,
      eraseItems: ['PHOTO'],
    });
    staff([list([failed]), one(failed)]);
    await open();
    expect(await screen.findByTestId(ids.failure)).toHaveTextContent(text);
    expect(screen.getByTestId(ids.retryBtn)).toHaveTextContent('Run it again');
  });

  it('shows the result with what was kept and why', async () => {
    const done = request({
      status: 'COMPLETED',
      completedAt: '2026-11-30T08:00:00.000Z',
      report: {
        __typename: 'ErasureReport',
        filesRemoved: 1,
        filesKept: 1,
        items: [
          { __typename: 'ErasureReportItem', key: 'PHOTO', erased: 2, kept: 0, reason: null },
          {
            __typename: 'ErasureReportItem',
            key: 'ADDRESSES',
            erased: 0,
            kept: 1,
            reason: 'SHARED',
          },
          {
            __typename: 'ErasureReportItem',
            key: 'MEDICAL_NOTES',
            erased: 0,
            kept: 0,
            reason: 'SETUP',
          },
          {
            __typename: 'ErasureReportItem',
            key: 'LEAVE_REASONS',
            erased: 0,
            kept: 0,
            reason: null,
          },
        ],
      },
    });
    staff([list([done]), one(done)]);
    await open();
    expect(await screen.findByTestId(ids.reportRow('PHOTO'))).toHaveTextContent('2 records erased');
    expect(screen.getByTestId(ids.reportRow('ADDRESSES'))).toHaveTextContent(
      'another record of this person',
    );
    expect(screen.getByTestId(ids.reportRow('MEDICAL_NOTES'))).toHaveTextContent('not in the');
    expect(screen.getByTestId(ids.reportRow('LEAVE_REASONS'))).toHaveTextContent('Nothing');
    expect(screen.getByTestId(ids.report)).toHaveTextContent('1 file removed');
    expect(screen.getByTestId(ids.reportFilesKept)).toHaveTextContent('1 file was kept');
  });

  const reportItem = (
    key: ErasureReportRow['key'],
    erased: number | null,
    kept: number | null,
    reason: ErasureReportRow['reason'],
  ): ErasureReportRow => ({ __typename: 'ErasureReportItem', key, erased, kept, reason });

  it('claims nothing where the counts are not given', async () => {
    const done = request({
      status: 'COMPLETED',
      completedAt: '2026-11-30T08:00:00.000Z',
      report: {
        __typename: 'ErasureReport',
        filesRemoved: null,
        filesKept: null,
        items: [
          reportItem('ADDRESSES', null, null, null),
          reportItem('PHOTO', null, null, 'SETUP'),
          reportItem('GUARDIAN_DETAILS', null, null, null),
          reportItem('MEDICAL_NOTES', 1, 0, null),
        ],
      },
    });
    staff([list([done]), one(done)]);
    await open();
    const addresses = await screen.findByTestId(ids.reportRow('ADDRESSES'));
    expect(addresses).toHaveTextContent('Processed, without a count');
    expect(addresses).not.toHaveTextContent(/erased|kept|\d/);
    expect(screen.getByTestId(ids.reportRow('GUARDIAN_DETAILS'))).toHaveTextContent(
      'Processed, without a count',
    );
    expect(screen.getByTestId(ids.reportRow('PHOTO'))).toHaveTextContent('not in the');
    expect(screen.getByTestId(ids.reportRow('MEDICAL_NOTES'))).toHaveTextContent('1 record erased');
    expect(screen.queryByTestId(ids.reportFiles)).not.toBeInTheDocument();
    expect(screen.queryByTestId(ids.reportFilesKept)).not.toBeInTheDocument();
  });

  it('does not call an uncounted row of a run that stopped done', async () => {
    const failed = request({
      status: 'FAILED',
      failureCode: 'ERASE_FAILED',
      studentState: 'LEFT',
      policyVersion: 1,
      eraseItems: ['PHOTO'],
      report: {
        __typename: 'ErasureReport',
        filesRemoved: null,
        filesKept: null,
        items: [reportItem('PHOTO', null, null, null)],
      },
    });
    staff([list([failed]), one(failed)]);
    await open();
    const row = await screen.findByTestId(ids.reportRow('PHOTO'));
    expect(row).toHaveTextContent('Started, without a count');
    expect(row).not.toHaveTextContent(/done|processed|erased/i);
  });

  it('says whose guardian details stayed', async () => {
    const done = request({
      status: 'COMPLETED',
      completedAt: '2026-11-30T08:00:00.000Z',
      report: {
        __typename: 'ErasureReport',
        filesRemoved: 0,
        filesKept: 0,
        items: [reportItem('GUARDIAN_DETAILS', 1, 1, 'OTHER_GUARDIAN')],
      },
    });
    staff([list([done]), one(done)]);
    await open();
    const row = await screen.findByTestId(ids.reportRow('GUARDIAN_DETAILS'));
    expect(row).toHaveTextContent("The asking guardian's occupation");
    expect(row).toHaveTextContent('Only the details of a guardian who asked are erased');
  });

  it('asks for a student before it records a written request', async () => {
    staff([list([])]);
    await click(ids.recordBtn);
    await click(ids.recordSaveBtn);
    expect(await screen.findByText('Choose a student.')).toBeInTheDocument();
    expect(screen.getByTestId(ids.recordStudent)).toHaveAttribute('aria-invalid', 'true');
  });

  it('says so when there are no requests', async () => {
    staff([list([])]);
    expect(await screen.findByTestId(ids.listEmpty)).toHaveTextContent('No erasure requests');
  });
});

describe('a guardian asks to erase a child’s data', () => {
  const profile = {
    request: { query: CONCERN_MY_PROFILE },
    result: {
      data: {
        myProfile: {
          __typename: 'MyGuardianProfile',
          type: 'guardian',
          children: [
            {
              __typename: 'MyGuardianChild',
              studentProfileId: 's1',
              firstName: { en: 'Aarav' },
              lastName: null,
            },
          ],
        },
      },
    },
  };
  const pick = async () => {
    await userEvent.click(await screen.findByTestId(ids.askBtn));
    await userEvent.click(await screen.findByTestId(ids.childSelect));
    await userEvent.click(await screen.findByRole('option', { name: 'Aarav' }));
  };

  it('shows the preview, asks once more and sends', async () => {
    renderWithProviders(<MyErasureCard />, {
      apolloMocks: [
        list([]),
        profile,
        preview(),
        {
          request: {
            query: REQUEST_DATA_ERASURE,
            variables: { input: { studentProfileId: 's1', erasureRequestNote: 'Please' } },
          },
          result: { data: { requestDataErasure: request() } },
        },
      ] as never[],
    });
    await pick();
    expect(await screen.findByTestId(ids.previewRow('PHOTO'))).toBeInTheDocument();
    await userEvent.type(screen.getByTestId(ids.noteInput), '  Please ');
    await click(ids.sendBtn);
    expect(await screen.findByTestId(ids.confirmDialog)).toHaveTextContent('for good');
    await click(ids.confirmBtn);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Your request is recorded. The institute will answer by 28/02/2027.',
      ),
    );
  });

  it.each([
    [
      'en',
      'Some of it may stay, when another record of this person at the institute needs it.',
      'without a count',
    ],
    ['hi', 'इसमें से कुछ रह सकता है', 'बिना गिनती के'],
  ] as const)('says what may stay, and gives the numbers, while asking (%s)', async (locale, note, uncounted) => {
    renderWithProviders(<MyErasureCard />, {
      locale,
      apolloMocks: [
        list([]),
        profile,
        preview(true, {
          items: [
            previewItem('GUARDIAN_DETAILS', true, null, null, null),
            previewItem('ADDRESSES', true, 1, 0, null),
          ],
        }),
      ] as never[],
    });
    await pick();
    expect(await screen.findByTestId(ids.previewMayStay)).toHaveTextContent(note);
    const guardian = screen.getByTestId(ids.previewRow('GUARDIAN_DETAILS'));
    expect(guardian).toHaveTextContent(uncounted);
    expect(guardian).not.toHaveTextContent(/\d/);
    expect(screen.getByTestId(ids.previewRow('ADDRESSES'))).toHaveTextContent('1');
  });

  it('explains a kept row that comes without a reason, and nothing that is not erased now', async () => {
    const shown = (items: object[]) =>
      renderWithProviders(<MyErasureCard />, {
        apolloMocks: [list([]), profile, preview(true, { items })] as never[],
      });
    const { unmount } = shown([previewItem('ADDRESSES', true, 0, 1, null)]);
    await pick();
    expect(await screen.findByTestId(ids.previewRow('ADDRESSES'))).toHaveTextContent(
      '1 record kept',
    );
    expect(screen.getByTestId(ids.previewMayStay)).toBeInTheDocument();
    unmount();
    shown([
      previewItem('ADDRESSES', true, 1, 0, null),
      previewItem('GUARDIAN_DETAILS', false, null, null, 'SETUP'),
    ]);
    await pick();
    expect(await screen.findByTestId(ids.previewRow('ADDRESSES'))).toHaveTextContent('1 record');
    expect(screen.queryByTestId(ids.previewMayStay)).not.toBeInTheDocument();
  });

  it('shows the staff every count and reason without the note', async () => {
    staff([list([request()]), one(request()), preview()]);
    await open();
    await screen.findByTestId(ids.previewRow('PHOTO'));
    expect(screen.queryByTestId(ids.previewMayStay)).not.toBeInTheDocument();
  });

  it('asks for a child and keeps a refusal in the form', async () => {
    renderWithProviders(<MyErasureCard />, {
      apolloMocks: [
        list([]),
        profile,
        preview(),
        {
          request: {
            query: REQUEST_DATA_ERASURE,
            variables: { input: { studentProfileId: 's1', erasureRequestNote: null } },
          },
          result: refusal('ERASURE_REQUEST_ALREADY_OPEN'),
        },
      ] as never[],
    });
    await userEvent.click(await screen.findByTestId(ids.askBtn));
    await click(ids.sendBtn);
    expect(await screen.findByText('Choose a child.')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(ids.childSelect));
    await userEvent.click(await screen.findByRole('option', { name: 'Aarav' }));
    await click(ids.sendBtn);
    await click(ids.confirmBtn);
    expect(await within(screen.getByTestId(ids.form)).findByRole('alert')).toHaveTextContent(
      'already has an erasure request',
    );
  });

  it('takes back an own request, named by the child', async () => {
    const mine = request({ canWithdraw: true, requestedByCaller: true });
    const takenBack = request({ status: 'WITHDRAWN', canWithdraw: false });
    renderWithProviders(<MyErasureCard />, {
      apolloMocks: [
        { ...list([mine]), maxUsageCount: 1 },
        // The list is read again after it.
        list([takenBack]),
        {
          request: { query: WITHDRAW_DATA_ERASURE, variables: { id: 'r1' } },
          result: { data: { withdrawDataErasureRequest: takenBack } },
        },
      ] as never[],
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Take back the request about Aarav' }),
    );
    await click(ids.withdrawConfirmBtn);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Request taken back'));
    expect(screen.queryByTestId(ids.withdrawBtn('r1'))).not.toBeInTheDocument();
  });

  it('offers nothing while viewing as someone else', async () => {
    auth.isImpersonated = true;
    renderWithProviders(<MyErasureCard />, {
      apolloMocks: [list([request({ canWithdraw: true })])] as never[],
    });
    expect(await screen.findByTestId(ids.impersonated)).toBeInTheDocument();
    await screen.findByTestId(ids.mineItem('r1'));
    expect(screen.queryByTestId(ids.askBtn)).not.toBeInTheDocument();
    expect(screen.queryByTestId(ids.withdrawBtn('r1'))).not.toBeInTheDocument();
  });

  it('loads more requests', async () => {
    const first = list([request()]);
    const more = list([request({ id: 'r2' })]);
    const page = first.result.data.dataErasureRequests;
    const mocks = [
      {
        ...first,
        result: {
          data: {
            dataErasureRequests: {
              ...page,
              pageInfo: { __typename: 'PageInfo', hasNextPage: true, endCursor: 'c1' },
              totalCount: 2,
            },
          },
        },
      },
      {
        ...more,
        request: {
          query: DATA_ERASURE_REQUESTS,
          variables: { filter: {}, first: ERASURE_PAGE_SIZE, after: 'c1' },
        },
      },
    ];
    // Pages are joined by the app's cache policy.
    const cache = new InMemoryCache({
      typePolicies: {
        Query: { fields: { dataErasureRequests: relayStylePagination(['filter']) } },
      },
    });
    renderWithProviders(
      <MockedProvider mocks={mocks} cache={cache}>
        <MyErasureCard />
      </MockedProvider>,
    );
    await click(ids.mineMoreBtn);
    expect(await screen.findByTestId(ids.mineItem('r2'))).toBeInTheDocument();
    expect(screen.getByTestId(ids.mineItem('r1'))).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId(ids.mineMoreBtn)).not.toBeInTheDocument());
  });

  it.each([
    'PENDING',
    'APPROVED',
    'IN_PROGRESS',
    'FAILED',
  ] as const)('shows the answer date of a request that is %s', async (status) => {
    renderWithProviders(<MyErasureCard />, {
      apolloMocks: [list([request({ status })])] as never[],
    });
    expect(await screen.findByTestId(ids.mineItem('r1'))).toHaveTextContent('Answer by 28/02/2027');
  });

  it('can be closed when no child is linked', async () => {
    renderWithProviders(<MyErasureCard />, {
      apolloMocks: [
        list([]),
        {
          ...profile,
          result: { data: { myProfile: { ...profile.result.data.myProfile, children: [] } } },
        },
      ] as never[],
    });
    await click(ids.askBtn);
    await click(ids.noChildrenCancelBtn);
    expect(await screen.findByTestId(ids.askBtn)).toBeInTheDocument();
  });
});
