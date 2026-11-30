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
  WITHDRAW_DATA_ERASURE,
} from '../erasure-queries';
import { ErasureRequestsCard } from '../erasure-requests-card';
import { MyErasureCard } from '../my-erasure-card';
import { CONCERN_MY_PROFILE } from '../privacy-concern-queries';

const auth = vi.hoisted(() => ({ isImpersonated: false }));
vi.mock('@roviq/auth', () => ({ useAuth: () => auth }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ids = testIds.instituteDataErasure;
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
const preview = (policySet = true) => ({
  request: { query: DATA_ERASURE_PREVIEW, variables: { studentProfileId: 's1' } },
  result: {
    data: {
      dataErasurePreview: {
        __typename: 'ErasurePreview',
        studentState: 'ENROLLED',
        policySet,
        items: policySet
          ? [
              { __typename: 'ErasurePreviewItem', key: 'PHOTO', count: 2, erased: true },
              { __typename: 'ErasurePreviewItem', key: 'ADDRESSES', count: 1, erased: false },
            ]
          : [],
      },
    },
  },
  maxUsageCount: 5,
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
      list([request()]),
      one(request()),
      preview(),
      {
        request: { query: APPROVE_DATA_ERASURE, variables: { id: 'r1' } },
        result: { data: { approveDataErasureRequest: approved } },
      },
    ]);
    await open();
    await click(ids.approveBtn);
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
  ])('keeps the refusal %s in the form', async (code) => {
    staff([
      list([request()]),
      one(request()),
      preview(false),
      { request: { query: APPROVE_DATA_ERASURE, variables: { id: 'r1' } }, result: refusal(code) },
    ]);
    await open();
    await click(ids.approveBtn);
    await userEvent.type(await screen.findByTestId(ids.approveInput), 'A-101');
    await click(ids.approveConfirmBtn);
    const dialog = screen.getByTestId(ids.approveDialog);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('not approved');
    expect(toast.error).not.toHaveBeenCalled();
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
    ['FILE_IN_USE', 'still used by another record'],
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
    renderWithProviders(<MyErasureCard />, {
      apolloMocks: [
        list([mine]),
        {
          request: { query: WITHDRAW_DATA_ERASURE, variables: { id: 'r1' } },
          result: {
            data: {
              withdrawDataErasureRequest: request({ status: 'WITHDRAWN', canWithdraw: false }),
            },
          },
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
});
