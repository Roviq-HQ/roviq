/**
 * ROV-168 — Component test for the admission applications page.
 *
 * Verifies the 18-status pipeline rendering, RTE badge, status-change action
 * visibility, the FEE_PAID → ENROLLED approve flow, and the documents dialog.
 */

import { CombinedGraphQLErrors } from '@apollo/client/errors';
import type { RawRuleOf } from '@casl/ability';
import { type AppAbility, ErrorCode } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addDays, formatISO } from 'date-fns';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../../messages/en/admission.json';
import studentsEn from '../../../../../../../../messages/en/students.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';

const { instituteAdmissionApplications } = testIds;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/institute/admission/applications',
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  notFound: vi.fn(),
  RedirectType: { push: 'push', replace: 'replace' },
}));

const setFilters = vi.hoisted(() => vi.fn());

vi.mock('../../../academics/use-academics', () => ({
  useStandards: () => ({
    standards: [
      { id: 'std-1', name: { en: 'Class 1' } },
      { id: 'std-2', name: { en: 'Class 2' } },
    ],
    loading: false,
  }),
}));

vi.mock('nuqs', () => {
  const cache = new WeakMap<object, [Record<string, unknown>, ReturnType<typeof vi.fn>]>();
  return {
    useQueryStates: (parsers: Record<string, unknown>) => {
      let entry = cache.get(parsers);
      if (!entry) {
        const defaults: Record<string, unknown> = { rteOnly: false };
        for (const key of Object.keys(parsers)) {
          if (!(key in defaults)) defaults[key] = null;
        }
        entry = [defaults, setFilters];
        cache.set(parsers, entry);
      }
      return entry;
    },
    parseAsString: { withDefault: () => ({}) },
    parseAsBoolean: { withDefault: () => ({ withDefault: () => ({}) }) },
  };
});

const baseApp = {
  id: 'app-1',
  enquiryId: null,
  academicYearId: 'ay-1',
  standardId: 'std-classroom-id-1234',
  standardName: { en: 'Class 1', hi: 'कक्षा 1' },
  sectionId: null,
  formData: { studentName: 'Diya Patel', parentName: 'Meera Patel' },
  isRteApplication: true,
  testScore: null,
  interviewScore: null,
  meritRank: null,
  rteLotteryRank: null,
  offeredAt: null,
  offerExpiresAt: null,
  offerAcceptBy: null,
  offerAcceptedAt: null,
  rejectionReason: null,
  rejectedAt: null,
  studentProfileId: null,
  version: 1,
  createdAt: new Date('2026-04-15T10:00:00Z').toISOString(),
  updatedAt: new Date('2026-04-15T10:00:00Z').toISOString(),
};

const unnamedApp = {
  ...baseApp,
  id: '01a2b3c4-d5e6-7f80-9a0b-1c2d3e4f5a6b',
  status: 'SUBMITTED',
  formData: {},
};
const feePaidApp = { ...baseApp, id: 'app-2', status: 'FEE_PAID', isRteApplication: false };
const offerApp = {
  ...baseApp,
  id: 'app-4',
  status: 'OFFER_MADE',
  offerExpiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
  offerAcceptBy: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
};
const lapsedOfferApp = {
  ...baseApp,
  id: 'app-5',
  status: 'OFFER_MADE',
  offerExpiresAt: '2026-05-01T18:29:59.999Z',
  offerAcceptBy: '2026-05-01',
};
const openEndedOfferApp = { ...baseApp, id: 'app-6', status: 'OFFER_MADE' };
const verifiedApp = { ...baseApp, id: 'app-7', status: 'DOCUMENTS_VERIFIED' };
const submittedApp = { ...baseApp, status: 'SUBMITTED' };
const rejectedApp = {
  ...baseApp,
  id: 'app-3',
  status: 'REJECTED',
  rejectionReason: 'Seats full for Class 1',
  rejectedAt: new Date('2026-04-16T10:00:00Z').toISOString(),
};

const birthCertificate = {
  id: 'doc-1',
  applicationId: 'app-1',
  type: 'BIRTH_CERTIFICATE',
  createdAt: new Date('2026-04-15T10:00:00Z').toISOString(),
  files: [
    { id: 'file-1', name: 'birth-certificate.pdf' },
    { id: 'file-2', name: 'page-2.jpg' },
  ],
};

const refetch = vi.fn();
const listState = { failed: false, unnamed: false, offers: false };
const updateApplication = vi.fn((_options: unknown) => Promise.resolve({}));
const extendOffer = vi.fn((_options: unknown) => Promise.resolve({}));
const approve = vi.fn((_options: unknown) => Promise.resolve({}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../use-admission', () => ({
  useApplications: () =>
    listState.failed
      ? {
          applications: [],
          totalCount: 0,
          hasNextPage: false,
          endCursor: null,
          loading: false,
          error: new Error('boom'),
          refetch,
          fetchMore: vi.fn(),
        }
      : {
          applications: listState.offers
            ? [offerApp, lapsedOfferApp, openEndedOfferApp, verifiedApp]
            : listState.unnamed
              ? [unnamedApp]
              : [submittedApp, feePaidApp, rejectedApp],
          totalCount: 3,
          hasNextPage: false,
          endCursor: null,
          loading: false,
          error: undefined,
          refetch,
          fetchMore: vi.fn(),
        },
  useApplicationStatusChanged: vi.fn(),
  useUpdateApplication: () => [updateApplication, { loading: false }],
  useExtendApplicationOffer: () => [extendOffer, { loading: false }],
  useApproveApplication: () => [approve, { loading: false }],
  useSectionsForAdmission: () => ({
    data: { sections: [{ id: 'sec-1', name: { en: 'A' }, capacity: 40, currentStrength: 12 }] },
    loading: false,
  }),
  useRejectApplication: () => [vi.fn(), { loading: false }],
  useApplicationDocuments: (applicationId: string | null) => ({
    data: applicationId ? { listApplicationDocuments: [birthCertificate] } : undefined,
    loading: false,
    error: undefined,
    refetch: vi.fn(),
  }),
  useAddApplicationDocument: () => [vi.fn(), { loading: false }],
  useRemoveApplicationDocument: () => [vi.fn(), { loading: false }],
}));

// Both talk to the API on their own; the dialog only places them.
vi.mock('@web/components/file-upload/file-upload', () => ({
  FileUpload: ({ label }: { label: string }) => <div>{label}</div>,
}));
vi.mock('@web/components/file-upload/file-download-button', () => ({
  FileDownloadButton: ({ label, testId }: { label: string; testId: string }) => (
    <button type="button" data-testid={testId}>
      {label}
    </button>
  ),
}));

import ApplicationsPage from '../page';

function renderPage(abilityRules?: RawRuleOf<AppAbility>[]) {
  return renderWithProviders(<ApplicationsPage />, {
    messages: { admission: messagesEn, students: studentsEn },
    abilityRules,
  });
}

describe('ApplicationsPage (component)', () => {
  it('renders title + applicant name pulled from formData', () => {
    renderPage();
    expect(screen.getByTestId('applications-title')).toHaveTextContent(
      messagesEn.applications.title,
    );
    expect(screen.getByTestId('application-applicant-app-1')).toHaveTextContent('Diya Patel');
  });

  it('shows a copyable id, not a shortened one, for an applicant without a name (ROV-360)', async () => {
    const user = userEvent.setup();
    listState.unnamed = true;
    renderPage();

    const cell = screen.getByTestId(instituteAdmissionApplications.applicant(unnamedApp.id));
    expect(cell).toHaveTextContent(messagesEn.applications.unnamedApplicant);
    expect(cell).not.toHaveTextContent(unnamedApp.id.slice(0, 8));

    await user.click(within(cell).getByTestId(testIds.copyId.button(unnamedApp.id, unnamedApp.id)));
    expect(await navigator.clipboard.readText()).toBe(unnamedApp.id);
    expect(toast.success).toHaveBeenCalledWith('Copied!', { duration: 2000 });
    listState.unnamed = false;
  });

  it('names the class applied for instead of showing its id', () => {
    renderPage();
    // All three fixture applications are for the same class.
    const table = within(screen.getByTestId(instituteAdmissionApplications.table));
    expect(table.getAllByText('Class 1')).toHaveLength(3);
    expect(screen.queryByText(/std-clas/)).not.toBeInTheDocument();
  });

  it('explains a refused approval in translated copy, not the server message', async () => {
    approve.mockRejectedValueOnce(
      new CombinedGraphQLErrors({
        errors: [
          {
            message: 'raw server text',
            extensions: { code: ErrorCode.SECTION_STANDARD_MISMATCH },
          },
        ],
      }),
    );
    renderPage();
    await userEvent.click(screen.getByTestId('application-approve-btn-app-2'));
    await userEvent.click(screen.getByTestId(instituteAdmissionApplications.approveSectionSelect));
    await userEvent.click(
      await screen.findByTestId(instituteAdmissionApplications.approveSectionOption('sec-1')),
    );
    await userEvent.click(screen.getByTestId(instituteAdmissionApplications.approveConfirmBtn));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(messagesEn.applications.approveDialog.error, {
        description: messagesEn.errors.sectionStandardMismatch,
      }),
    );
  });

  it('renders the RTE badge only on RTE applications', () => {
    renderPage();
    expect(screen.getByTestId('application-rte-app-1')).toHaveTextContent(
      messagesEn.applications.rteBadge,
    );
    expect(screen.queryByTestId('application-rte-app-2')).not.toBeInTheDocument();
  });

  it('shows status badges with localised labels', () => {
    renderPage();
    expect(screen.getByTestId('application-status-app-1')).toHaveTextContent(
      messagesEn.applicationStatuses.SUBMITTED,
    );
    expect(screen.getByTestId('application-status-app-2')).toHaveTextContent(
      messagesEn.applicationStatuses.FEE_PAID,
    );
  });

  it('only surfaces the approve button on FEE_PAID applications', () => {
    renderPage();
    expect(screen.queryByTestId('application-approve-btn-app-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('application-approve-btn-app-2')).toBeInTheDocument();
  });

  it('opens the approve confirmation dialog when approve is clicked', async () => {
    renderPage();
    await userEvent.click(screen.getByTestId('application-approve-btn-app-2'));
    const dialog = await screen.findByTestId('approve-application-dialog');
    expect(
      within(dialog).getByText(messagesEn.applications.approveDialog.title),
    ).toBeInTheDocument();
  });

  it('opens the status-change dialog with valid next states', async () => {
    renderPage();
    await userEvent.click(screen.getByTestId('application-status-btn-app-1'));
    expect(await screen.findByTestId('status-change-dialog')).toBeInTheDocument();
  });

  describe('offers (ROV-270)', () => {
    beforeEach(() => {
      listState.offers = true;
      updateApplication.mockClear();
      extendOffer.mockClear();
    });
    afterEach(() => {
      listState.offers = false;
    });

    const serverError = (code: string) =>
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw server text', extensions: { code } }],
      });
    const daysAhead = (days: number) =>
      formatISO(addDays(new Date(), days), { representation: 'date' });

    async function chooseStatus(applicationId: string, label: string) {
      await userEvent.click(screen.getByTestId(`application-status-btn-${applicationId}`));
      await userEvent.click(
        await screen.findByTestId(instituteAdmissionApplications.statusChangeSelect),
      );
      await userEvent.click(await screen.findByRole('option', { name: label }));
    }
    const submitStatus = () =>
      userEvent.click(screen.getByTestId(instituteAdmissionApplications.statusChangeSubmitBtn));

    it('shows the deadline of an offer, and lets only an open one move it', () => {
      renderPage();
      const { offerDeadline, extendOfferAction } = instituteAdmissionApplications;
      expect(screen.getByTestId(offerDeadline('app-4'))).toHaveTextContent(/^Accept by /);
      expect(screen.getByTestId(offerDeadline('app-5'))).toHaveTextContent(/^Deadline was /);
      expect(screen.getByTestId(offerDeadline('app-6'))).toHaveTextContent(
        messagesEn.applications.offer.noDeadline,
      );
      expect(screen.queryByTestId(offerDeadline('app-7'))).not.toBeInTheDocument();
      expect(screen.getByTestId(extendOfferAction('app-4'))).toBeInTheDocument();
      expect(screen.queryByTestId(extendOfferAction('app-5'))).not.toBeInTheDocument();
      expect(screen.getByTestId(extendOfferAction('app-6'))).toBeInTheDocument();
    });

    it('asks for the deadline only with an offer, and sends the suggested day', async () => {
      renderPage();
      await chooseStatus('app-7', messagesEn.applicationStatuses.WAITLISTED);
      expect(
        screen.queryByTestId(instituteAdmissionApplications.offerAcceptByInput),
      ).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId(instituteAdmissionApplications.statusChangeSelect));
      await userEvent.click(
        await screen.findByRole('option', { name: messagesEn.applicationStatuses.OFFER_MADE }),
      );
      expect(
        await screen.findByTestId(instituteAdmissionApplications.offerAcceptByInput),
      ).toHaveValue(daysAhead(7));
      await submitStatus();

      await waitFor(() =>
        expect(updateApplication).toHaveBeenCalledWith({
          variables: {
            id: 'app-7',
            input: { status: 'OFFER_MADE', offerAcceptBy: daysAhead(7) },
          },
        }),
      );
    });

    it('sends no deadline with another status and never offers EXPIRED', async () => {
      renderPage();
      await userEvent.click(screen.getByTestId('application-status-btn-app-4'));
      await userEvent.click(
        await screen.findByTestId(instituteAdmissionApplications.statusChangeSelect),
      );
      expect(
        screen.queryByRole('option', { name: messagesEn.applicationStatuses.EXPIRED }),
      ).not.toBeInTheDocument();
      await userEvent.click(
        await screen.findByRole('option', { name: messagesEn.applicationStatuses.OFFER_ACCEPTED }),
      );
      await submitStatus();
      await waitFor(() =>
        expect(updateApplication).toHaveBeenCalledWith({
          variables: { id: 'app-4', input: { status: 'OFFER_ACCEPTED' } },
        }),
      );
    });

    it('shows a refused deadline under the field and an expired offer above the button', async () => {
      renderPage();
      updateApplication.mockRejectedValueOnce(serverError(ErrorCode.OFFER_DEADLINE_INVALID));
      await chooseStatus('app-7', messagesEn.applicationStatuses.OFFER_MADE);
      await submitStatus();
      expect(await screen.findByText(messagesEn.errors.offerDeadlineInvalid)).toBeInTheDocument();
      expect(screen.queryByTestId(testIds.form.submitError)).not.toBeInTheDocument();

      // Another status hides the field; its error must not block the submit.
      await userEvent.click(screen.getByTestId(instituteAdmissionApplications.statusChangeSelect));
      await userEvent.click(
        await screen.findByRole('option', { name: messagesEn.applicationStatuses.WAITLISTED }),
      );
      await submitStatus();
      await waitFor(() =>
        expect(updateApplication).toHaveBeenLastCalledWith({
          variables: { id: 'app-7', input: { status: 'WAITLISTED' } },
        }),
      );

      updateApplication.mockRejectedValueOnce(serverError(ErrorCode.OFFER_EXPIRED));
      await chooseStatus('app-5', messagesEn.applicationStatuses.OFFER_ACCEPTED);
      await submitStatus();
      const alert = await screen.findByTestId(testIds.form.submitError);
      expect(alert).toHaveTextContent(messagesEn.errors.offerExpired);
      expect(alert).not.toHaveTextContent('raw server text');
    });

    it('shows the institute day, and saves it unchanged, in a browser east of the institute', async () => {
      vi.stubEnv('TZ', 'Pacific/Auckland');
      try {
        // Already the next day in this browser when the Indian day ends.
        expect(new Date('2026-05-01T18:29:59.999Z').getDate()).toBe(2);
        renderPage();
        expect(
          screen.getByTestId(instituteAdmissionApplications.offerDeadline('app-5')),
        ).toHaveTextContent('Deadline was 01 May 2026');

        await userEvent.click(
          screen.getByTestId(instituteAdmissionApplications.extendOfferAction('app-4')),
        );
        await userEvent.click(
          await screen.findByTestId(instituteAdmissionApplications.extendOfferSubmitBtn),
        );
        await waitFor(() =>
          expect(extendOffer).toHaveBeenCalledWith({
            variables: { id: 'app-4', acceptBy: offerApp.offerAcceptBy },
          }),
        );
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('moves the deadline from the current one', async () => {
      renderPage();
      await userEvent.click(
        screen.getByTestId(instituteAdmissionApplications.extendOfferAction('app-4')),
      );
      const input = await screen.findByTestId(instituteAdmissionApplications.offerAcceptByInput);
      expect(input).toHaveValue(offerApp.offerAcceptBy);
      const submit = screen.getByTestId(instituteAdmissionApplications.extendOfferSubmitBtn);
      fireEvent.change(input, { target: { value: '' } });
      await userEvent.click(submit);
      expect(
        await screen.findByText(messagesEn.applications.offer.acceptByRequired),
      ).toBeInTheDocument();
      expect(extendOffer).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: daysAhead(20) } });
      await userEvent.click(
        screen.getByTestId(instituteAdmissionApplications.extendOfferSubmitBtn),
      );
      await waitFor(() =>
        expect(extendOffer).toHaveBeenCalledWith({
          variables: { id: 'app-4', acceptBy: daysAhead(20) },
        }),
      );
    });
  });

  it('lists the documents of an open application with one button per page and lets them change', async () => {
    renderPage();
    await userEvent.click(screen.getByTestId(instituteAdmissionApplications.documentsBtn('app-1')));

    const dialog = await screen.findByTestId(instituteAdmissionApplications.documentsDialog);
    const row = within(dialog).getByTestId(instituteAdmissionApplications.documentRow('doc-1'));
    expect(row).toHaveTextContent(studentsEn.detail.documents.types.BIRTH_CERTIFICATE);
    expect(
      within(row).getByTestId(instituteAdmissionApplications.documentPageBtn('file-1')),
    ).toHaveTextContent('Page 1');
    expect(
      within(row).getByTestId(instituteAdmissionApplications.documentPageBtn('file-2')),
    ).toHaveTextContent('Page 2');
    expect(
      within(row).getByTestId(instituteAdmissionApplications.documentRemoveBtn('doc-1')),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByTestId(instituteAdmissionApplications.documentAddBtn),
    ).toBeDisabled();
  });

  it('shows the documents of a closed application without add or remove', async () => {
    renderPage();
    await userEvent.click(screen.getByTestId(instituteAdmissionApplications.documentsBtn('app-3')));

    const dialog = await screen.findByTestId(instituteAdmissionApplications.documentsDialog);
    expect(
      within(dialog).getByTestId(instituteAdmissionApplications.documentsClosedNote),
    ).toHaveTextContent(messagesEn.applications.documentsDialog.closed);
    expect(
      within(dialog).getByTestId(instituteAdmissionApplications.documentPageBtn('file-1')),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByTestId(instituteAdmissionApplications.documentAddBtn),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByTestId(instituteAdmissionApplications.documentRemoveBtn('doc-1')),
    ).not.toBeInTheDocument();
  });

  it('shows the rejection reason only on applications that have one', () => {
    renderPage();
    expect(
      screen.getByTestId(instituteAdmissionApplications.rejectionReason('app-3')),
    ).toHaveTextContent('Reason: Seats full for Class 1');
    expect(
      screen.queryByTestId(instituteAdmissionApplications.rejectionReason('app-1')),
    ).not.toBeInTheDocument();
  });

  it('offers Change status only where a status can still be picked by hand', () => {
    renderPage();
    // FEE_PAID's only next step is enrolment, through Approve; REJECTED is terminal.
    expect(screen.queryByTestId('application-status-btn-app-2')).not.toBeInTheDocument();
    expect(screen.queryByTestId('application-status-btn-app-3')).not.toBeInTheDocument();
    expect(screen.getByTestId('application-status-btn-app-1')).toBeEnabled();
  });

  it('filters by a standard picked from the institute’s standards', async () => {
    renderPage();
    await userEvent.click(screen.getByTestId(instituteAdmissionApplications.standardFilter));
    await userEvent.click(await screen.findByRole('option', { name: 'Class 2' }));

    expect(setFilters).toHaveBeenCalledWith({ standardId: 'std-2' });
  });

  it('requires a section before the approve dialog can be confirmed', async () => {
    renderPage();
    await userEvent.click(screen.getByTestId('application-approve-btn-app-2'));
    const confirm = await screen.findByTestId(instituteAdmissionApplications.approveConfirmBtn);
    expect(confirm).toBeDisabled();

    await userEvent.click(screen.getByTestId(instituteAdmissionApplications.approveSectionSelect));
    await userEvent.click(
      await screen.findByTestId(instituteAdmissionApplications.approveSectionOption('sec-1')),
    );
    await userEvent.click(confirm);

    expect(approve).toHaveBeenCalledWith({ variables: { id: 'app-2', sectionId: 'sec-1' } });
  });

  it('asks for a reason when the chosen section is at its hard maximum, then sends it', async () => {
    approve.mockRejectedValueOnce(
      new CombinedGraphQLErrors({
        errors: [
          { message: 'raw server text', extensions: { code: ErrorCode.SECTION_CAPACITY_EXCEEDED } },
        ],
      }),
    );
    renderPage();
    await userEvent.click(screen.getByTestId('application-approve-btn-app-2'));
    await userEvent.click(screen.getByTestId(instituteAdmissionApplications.approveSectionSelect));
    await userEvent.click(
      await screen.findByTestId(instituteAdmissionApplications.approveSectionOption('sec-1')),
    );
    const confirm = screen.getByTestId(instituteAdmissionApplications.approveConfirmBtn);
    expect(
      screen.queryByTestId(instituteAdmissionApplications.approveOverrideReasonInput),
    ).not.toBeInTheDocument();
    await userEvent.click(confirm);

    // The dialog stays open with the reason field, and cannot be confirmed without a reason.
    const reason = await screen.findByTestId(
      instituteAdmissionApplications.approveOverrideReasonInput,
    );
    expect(toast.error).toHaveBeenCalledWith(messagesEn.applications.approveDialog.error, {
      description: messagesEn.errors.sectionCapacityExceeded,
    });
    expect(confirm).toBeDisabled();

    await userEvent.type(reason, ' Sibling studies here ');
    await userEvent.click(confirm);

    expect(approve).toHaveBeenLastCalledWith({
      variables: { id: 'app-2', sectionId: 'sec-1', overrideReason: 'Sibling studies here' },
    });
  });

  it('shows an error with retry, not the empty state, when the list fails to load', async () => {
    listState.failed = true;
    try {
      renderPage();
      expect(screen.getByTestId(instituteAdmissionApplications.loadError)).toHaveTextContent(
        messagesEn.applications.loadError.title,
      );
      expect(
        screen.queryByTestId(instituteAdmissionApplications.emptyNoData),
      ).not.toBeInTheDocument();

      refetch.mockClear();
      await userEvent.click(screen.getByTestId(instituteAdmissionApplications.loadErrorRetryBtn));
      expect(refetch).toHaveBeenCalledTimes(1);
    } finally {
      listState.failed = false;
    }
  });

  describe('cards on a phone (ROV-236)', () => {
    const { card, cardAction } = instituteAdmissionApplications;
    afterEach(() => {
      listState.offers = false;
    });

    it('shows applicant, class, status and offer deadline', () => {
      listState.offers = true;
      renderPage();
      const offer = screen.getByTestId(card('app-4'));
      expect(offer).toHaveTextContent('Diya Patel');
      expect(offer).toHaveTextContent('Class 1');
      expect(offer).toHaveTextContent(messagesEn.applicationStatuses.OFFER_MADE);
      expect(offer).toHaveTextContent(/Accept by /);
      expect(offer).toHaveTextContent(messagesEn.applications.rteBadge);
      expect(screen.getByTestId(card('app-5'))).toHaveTextContent(/Deadline was /);
    });

    it('shows the rejection reason and offers the same actions as the row', async () => {
      renderPage();
      expect(screen.getByTestId(card('app-3'))).toHaveTextContent('Seats full for Class 1');
      expect(screen.queryByTestId(cardAction('reject', 'app-3'))).not.toBeInTheDocument();
      expect(screen.queryByTestId(cardAction('approve', 'app-1'))).not.toBeInTheDocument();
      expect(screen.getByTestId(cardAction('reject', 'app-1'))).toBeInTheDocument();

      await userEvent.click(screen.getByTestId(cardAction('approve', 'app-2')));
      expect(
        await screen.findByTestId(instituteAdmissionApplications.approveDialog),
      ).toBeInTheDocument();
    });

    it('moves an offer’s deadline from the card', async () => {
      listState.offers = true;
      renderPage();
      await userEvent.click(screen.getByTestId(cardAction('changeDeadline', 'app-4')));
      expect(
        await screen.findByTestId(instituteAdmissionApplications.offerAcceptByInput),
      ).toBeInTheDocument();
    });

    it('offers only the documents to a role that may not update applications', () => {
      renderPage([{ action: 'read', subject: 'Application' }]);
      expect(screen.getByTestId(cardAction('documents', 'app-1'))).toBeInTheDocument();
      for (const action of ['changeStatus', 'approve', 'reject'] as const) {
        for (const id of ['app-1', 'app-2']) {
          expect(screen.queryByTestId(cardAction(action, id))).not.toBeInTheDocument();
        }
      }
    });
  });
});
