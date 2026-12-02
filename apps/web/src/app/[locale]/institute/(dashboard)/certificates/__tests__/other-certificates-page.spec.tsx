import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { AcademicStatus, ErrorCode } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../messages/en/certificates.json';
import errorEn from '../../../../../../../messages/en/error.json';
import messagesHi from '../../../../../../../messages/hi/certificates.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/institute/certificates/other',
}));

// Stable results: a new object per render would re-fire the dialog's reset effect.
interface CertificateRow {
  id: string;
  serialNumber: string;
  studentProfileId: string | null;
  studentFirstName: Record<string, string> | null;
  studentLastName: Record<string, string> | null;
  studentAdmissionNumber: string | null;
  purpose: string;
  status: string;
  approvals: Array<{
    roleId: string;
    roleName: Record<string, string> | null;
    decision: string | null;
    decidedAt: string | null;
    reason: string | null;
  }>;
  awaitingCaller: boolean;
  cancelReason: string | null;
  createdAt: string;
}
const draftCertificate: CertificateRow = {
  id: 'cert-1',
  serialNumber: 'CERT/BON/0001',
  studentProfileId: null,
  studentFirstName: null,
  studentLastName: null,
  studentAdmissionNumber: null,
  purpose: 'Scholarship application',
  status: 'DRAFT',
  approvals: [],
  awaitingCaller: false,
  cancelReason: null,
  createdAt: '2026-11-25T10:00:00.000Z',
};
const pendingCertificate: CertificateRow = {
  ...draftCertificate,
  id: 'cert-2',
  serialNumber: 'CERT/BON/0002',
  status: 'PENDING_APPROVAL',
  approvals: [
    {
      roleId: 'role-principal',
      roleName: { en: 'principal' },
      decision: null,
      decidedAt: null,
      reason: null,
    },
  ],
  awaitingCaller: true,
};
const certificatesResult: { certificates: CertificateRow[]; loading: boolean } = {
  certificates: [],
  loading: false,
};
const mutationResult: [ReturnType<typeof vi.fn>, { loading: boolean }] = [
  vi.fn(),
  { loading: false },
];
const emptyQuery = { data: undefined };
const useStudentPickerMock = vi.fn((_search: string, _filter?: unknown) => emptyQuery);
const templatesResult = {
  data: {
    listCertificateTemplates: [
      {
        id: 'tpl-1',
        name: { en: 'Bonafide (CBSE)' },
        type: 'BONAFIDE_CERTIFICATE',
        isActive: true,
      },
      {
        id: 'tpl-2',
        name: { en: 'Bonafide (short)' },
        type: 'BONAFIDE_CERTIFICATE',
        isActive: true,
      },
    ],
  },
  loading: false,
};
const noTemplatesResult = { data: { listCertificateTemplates: [] }, loading: false };
const refetchTemplates = vi.fn();
const failedTemplatesResult = {
  data: undefined,
  loading: false,
  error: new CombinedGraphQLErrors({
    errors: [{ message: 'raw server text', extensions: { code: ErrorCode.FORBIDDEN } }],
  }),
  refetch: refetchTemplates,
};
const useCertificateTemplatesMock = vi.fn(
  (
    _type: string,
  ): typeof templatesResult | typeof noTemplatesResult | typeof failedTemplatesResult =>
    templatesResult,
);
const approveMutation: [ReturnType<typeof vi.fn>, { loading: boolean }] = [
  vi.fn(),
  { loading: false },
];
const rejectMutation: [ReturnType<typeof vi.fn>, { loading: boolean }] = [
  vi.fn(),
  { loading: false },
];
const cancelMutation: [ReturnType<typeof vi.fn>, { loading: boolean }] = [
  vi.fn(),
  { loading: false },
];
const previewResult = {
  data: {
    previewCertificate: {
      html: '<p>preview</p>',
      facts: { studentName: 'Asha Verma', motherName: '' },
      missingFacts: ['motherName'],
    },
  },
  loading: false,
};
const templateDetails = {
  data: {
    certificateTemplate: {
      id: 'tpl-1',
      type: 'SPORTS_CERTIFICATE',
      name: { en: 'Sports' },
      isActive: true,
      templateContent: '{{studentName}} took part in {{eventName}}.',
      fields: [{ key: 'eventName', label: { en: 'Event', hi: 'इवेंट' }, required: true }],
      approvalChain: [{ roleId: 'role-principal', roleName: { en: 'principal' } }],
      version: 1,
      updatedAt: '2026-12-01T10:00:00.000Z',
    },
  },
};
vi.mock('../use-certificate-templates', () => ({
  useCertificateTemplate: () => templateDetails,
}));
vi.mock('../use-certificates', () => ({
  useCertificates: () => certificatesResult,
  useIssueCertificate: () => mutationResult,
  useApproveCertificate: () => approveMutation,
  useRejectCertificate: () => rejectMutation,
  useRequestCertificate: () => mutationResult,
  useCancelCertificate: () => cancelMutation,
  useCertificatePreview: (input: unknown) => (input ? previewResult : emptyQuery),
  useCertificateTemplates: (type: string) => useCertificateTemplatesMock(type),
  useStudentPicker: (search: string, filter?: unknown) => useStudentPickerMock(search, filter),
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

import OtherCertificatesPage from '../other/page';

async function openBonafideDialog(messages: typeof messagesEn) {
  await userEvent.click(
    screen.getByRole('button', {
      name: messages.other.issueButton.replace('{type}', messages.types.BONAFIDE_CERTIFICATE),
    }),
  );
  return screen.findByRole('dialog');
}

describe('OtherCertificatesPage — certificate list', () => {
  it('labels a draft certificate with its translated status', () => {
    certificatesResult.certificates = [draftCertificate];
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });

    expect(screen.getByText(messagesEn.certificateStatuses.DRAFT)).toBeInTheDocument();
    expect(screen.queryByText('certificates.certificateStatuses.DRAFT')).not.toBeInTheDocument();
    certificatesResult.certificates = [];
  });

  const STUDENT_ID = '01a2b3c4-d5e6-7f80-9a0b-1c2d3e4f5a6b';

  it("shows the student's name and admission number, never a shortened id (ROV-360)", () => {
    certificatesResult.certificates = [
      {
        ...draftCertificate,
        studentProfileId: STUDENT_ID,
        studentFirstName: { en: 'Asha', hi: 'आशा' },
        studentLastName: { en: 'Verma', hi: 'वर्मा' },
        studentAdmissionNumber: 'ADM-0042',
      },
    ];
    renderWithProviders(<OtherCertificatesPage />, { locale: 'hi' });

    const cell = screen.getByTestId(testIds.instituteCertificatesOther.student('cert-1'));
    expect(within(cell).getByRole('button', { name: 'आशा वर्मा' })).toBeInTheDocument();
    expect(cell).toHaveTextContent(
      messagesHi.columns.admissionNumber.replace('{number}', 'ADM-0042'),
    );
    expect(screen.queryByText(new RegExp(STUDENT_ID.slice(0, 8)))).not.toBeInTheDocument();
    certificatesResult.certificates = [];
  });

  it('says "Unknown student" when the student can no longer be read (ROV-360)', () => {
    certificatesResult.certificates = [{ ...draftCertificate, studentProfileId: STUDENT_ID }];
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });

    expect(
      screen.getByTestId(testIds.instituteCertificatesOther.student('cert-1')),
    ).toHaveTextContent(messagesEn.columns.unknownStudent);
    expect(screen.queryByText(new RegExp(STUDENT_ID.slice(0, 8)))).not.toBeInTheDocument();
    certificatesResult.certificates = [];
  });
});

describe('OtherCertificatesPage — issue dialog', () => {
  it("offers the institute's templates of the dialog's type by name", async () => {
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });
    await openBonafideDialog(messagesEn);

    expect(useCertificateTemplatesMock).toHaveBeenCalledWith('BONAFIDE_CERTIFICATE');
    expect(screen.getByText(messagesEn.other.dialog.templateLabel)).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: 'Bonafide (CBSE)', hidden: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: 'Bonafide (short)', hidden: true }),
    ).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Paste template UUID')).not.toBeInTheDocument();
  });

  it('says so when the institute has no template of this type', async () => {
    useCertificateTemplatesMock.mockImplementation(() => noTemplatesResult);
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });
    await openBonafideDialog(messagesEn);

    const empty = messagesEn.other.dialog.noTemplates.replace(
      '{type}',
      messagesEn.types.BONAFIDE_CERTIFICATE,
    );
    expect(screen.getByRole('option', { name: empty, hidden: true })).toBeDisabled();
    useCertificateTemplatesMock.mockImplementation(() => templatesResult);
  });

  it('shows the translated error and a retry when the templates fail to load, not "no templates"', async () => {
    useCertificateTemplatesMock.mockImplementation(() => failedTemplatesResult);
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });
    await openBonafideDialog(messagesEn);

    expect(await screen.findByRole('alert')).toHaveTextContent(errorEn.FORBIDDEN);
    const empty = messagesEn.other.dialog.noTemplates.replace(
      '{type}',
      messagesEn.types.BONAFIDE_CERTIFICATE,
    );
    expect(screen.queryByRole('option', { name: empty, hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByText('raw server text')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: errorEn.tryAgain }));
    expect(refetchTemplates).toHaveBeenCalled();
    useCertificateTemplatesMock.mockImplementation(() => templatesResult);
  });

  it('shows the purpose rule in Hindi', async () => {
    renderWithProviders(<OtherCertificatesPage />, {
      locale: 'hi',
      messages: { certificates: messagesHi },
    });
    await openBonafideDialog(messagesHi);

    const purpose = screen.getByLabelText(messagesHi.other.dialog.purposeLabel);
    await userEvent.type(purpose, 'ab');
    await userEvent.tab();

    expect(
      await screen.findByText(messagesHi.other.dialog.errors.purposeRequired),
    ).toBeInTheDocument();
  });

  it('offers only enrolled students, as the TC dialog does', async () => {
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });

    expect(await openBonafideDialog(messagesEn)).toBeInTheDocument();
    expect(useStudentPickerMock).toHaveBeenCalledWith('', {
      academicStatus: [AcademicStatus.ENROLLED],
    });
    expect(useStudentPickerMock).not.toHaveBeenCalledWith('', undefined);
  });
});

describe('OtherCertificatesPage — approvals', () => {
  it('shows whose approval a certificate waits for, and Approve/Reject to that role', () => {
    certificatesResult.certificates = [pendingCertificate];
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });

    expect(
      screen.getByTestId(testIds.instituteCertificatesOther.approval('cert-2')),
    ).toHaveTextContent('Waiting for you');
    expect(
      screen.getByTestId(testIds.instituteCertificatesOther.approveBtn('cert-2')),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId(testIds.instituteCertificatesOther.rejectBtn('cert-2')),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId(testIds.instituteCertificatesOther.issueBtn('cert-2')),
    ).not.toBeInTheDocument();
    certificatesResult.certificates = [];
  });

  it('hides Approve and Reject without the abilities', () => {
    certificatesResult.certificates = [pendingCertificate];
    renderWithProviders(<OtherCertificatesPage />, {
      messages: { certificates: messagesEn },
      abilityRules: [{ action: 'read', subject: 'Certificate' }],
    });

    expect(
      screen.queryByTestId(testIds.instituteCertificatesOther.approveBtn('cert-2')),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId(testIds.instituteCertificatesOther.rejectBtn('cert-2')),
    ).not.toBeInTheDocument();
    certificatesResult.certificates = [];
  });

  it('offers Issue for a draft certificate', () => {
    certificatesResult.certificates = [draftCertificate];
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });

    expect(
      screen.getByTestId(testIds.instituteCertificatesOther.issueBtn('cert-1')),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId(testIds.instituteCertificatesOther.approval('cert-1')),
    ).toHaveTextContent(messagesEn.other.approval.none);
    certificatesResult.certificates = [];
  });

  it('approves through the mutation', async () => {
    certificatesResult.certificates = [pendingCertificate];
    approveMutation[0].mockResolvedValue({ data: {} });
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });

    await userEvent.click(
      screen.getByTestId(testIds.instituteCertificatesOther.approveBtn('cert-2')),
    );
    expect(approveMutation[0]).toHaveBeenCalledWith({ variables: { id: 'cert-2' } });
    certificatesResult.certificates = [];
  });

  it('asks for a reason before rejecting, and shows the refusal in the dialog', async () => {
    certificatesResult.certificates = [pendingCertificate];
    rejectMutation[0].mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [
          { message: 'raw', extensions: { code: ErrorCode.CERTIFICATE_APPROVAL_NOT_YOURS } },
        ],
      }),
    );
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });

    await userEvent.click(
      screen.getByTestId(testIds.instituteCertificatesOther.rejectBtn('cert-2')),
    );
    await userEvent.click(
      await screen.findByTestId(testIds.instituteCertificatesOther.rejectSubmitBtn),
    );
    expect(
      await screen.findByText(messagesEn.other.rejectDialog.reasonRequired),
    ).toBeInTheDocument();
    expect(rejectMutation[0]).not.toHaveBeenCalled();

    await userEvent.type(
      screen.getByTestId(testIds.instituteCertificatesOther.rejectReason),
      'Event not held',
    );
    await userEvent.click(screen.getByTestId(testIds.instituteCertificatesOther.rejectSubmitBtn));

    expect(rejectMutation[0]).toHaveBeenCalledWith({
      variables: { input: { id: 'cert-2', reason: 'Event not held' } },
    });
    expect(await screen.findByText(messagesEn.other.errors.approvalNotYours)).toBeInTheDocument();
    expect(screen.queryByText('raw')).not.toBeInTheDocument();
    certificatesResult.certificates = [];
  });
});

describe('OtherCertificatesPage — template fields in the issue dialog', () => {
  it("asks for the template's own fields and names its approvers", async () => {
    renderWithProviders(<OtherCertificatesPage />, {
      locale: 'hi',
      messages: { certificates: messagesHi },
    });
    await openBonafideDialog(messagesHi);

    expect(
      screen.getByTestId(testIds.instituteCertificatesOther.fieldInput('eventName')),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/इवेंट/)).toBeInTheDocument();
    expect(screen.getByTestId(testIds.instituteCertificatesOther.approvalNote)).toBeInTheDocument();
  });
});

describe('OtherCertificatesPage — cancel', () => {
  it('lets an admin cancel a certificate not yet issued, with a reason', async () => {
    certificatesResult.certificates = [draftCertificate];
    cancelMutation[0].mockResolvedValue({ data: {} });
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });

    await userEvent.click(
      screen.getByTestId(testIds.instituteCertificatesOther.cancelBtn('cert-1')),
    );
    await userEvent.type(
      await screen.findByTestId(testIds.instituteCertificatesOther.rejectReason),
      'Wrong student',
    );
    await userEvent.click(screen.getByTestId(testIds.instituteCertificatesOther.rejectSubmitBtn));

    expect(cancelMutation[0]).toHaveBeenCalledWith({
      variables: { input: { id: 'cert-1', reason: 'Wrong student' } },
    });
    certificatesResult.certificates = [];
  });

  it('offers no cancel for an issued certificate', () => {
    certificatesResult.certificates = [{ ...draftCertificate, id: 'cert-3', status: 'ISSUED' }];
    renderWithProviders(<OtherCertificatesPage />, { messages: { certificates: messagesEn } });
    expect(
      screen.queryByTestId(testIds.instituteCertificatesOther.cancelBtn('cert-3')),
    ).not.toBeInTheDocument();
    certificatesResult.certificates = [];
  });
});
