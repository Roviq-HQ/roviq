import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { ErrorCode } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../../messages/en/certificates.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/institute/certificates/templates',
}));

const rolesResult = {
  data: {
    certificateApproverRoles: [
      { id: 'role-principal', name: { en: 'principal' } },
      { id: 'role-clerk', name: { en: 'admin_clerk' } },
    ],
  },
};
const templatesResult = { data: { certificateTemplatesForEditing: [] }, loading: false };
vi.mock('../../use-certificate-templates', () => ({
  useApproverRoles: () => rolesResult,
  useAllCertificateTemplates: () => templatesResult,
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

import CertificateTemplatesPage from '../page';
import { EMPTY_TEMPLATE, TemplateForm, type TemplateFormValues } from '../template-form';

const ids = testIds.instituteCertificateTemplates;
const form = messagesEn.templates.form;

const SPORTS: TemplateFormValues = {
  ...EMPTY_TEMPLATE,
  type: 'SPORTS_CERTIFICATE',
  name: { en: 'Sports', hi: '' },
  templateContent: '{{studentName}} took part in {{eventName}}.\n\n{{purpose}}',
  fields: [{ key: 'eventName', labelEn: 'Event', labelHi: '', required: true }],
};

function renderForm(initial: TemplateFormValues, onSubmit = vi.fn().mockResolvedValue(undefined)) {
  renderWithProviders(
    <TemplateForm initial={initial} typeFixed={false} submitLabel="Save" onSubmit={onSubmit} />,
    { messages: { certificates: messagesEn } },
  );
  return onSubmit;
}

describe('TemplateForm', () => {
  it('previews the text with sample values and the field label', () => {
    renderForm(SPORTS);

    const preview = screen.getByTestId(ids.preview);
    expect(preview).toHaveTextContent('Asha Verma took part in [Event].');
    expect(preview).toHaveTextContent('Scholarship application');
  });

  it('names a placeholder that is no field, and does not submit', async () => {
    const onSubmit = renderForm({
      ...SPORTS,
      templateContent: '{{studentName}} won {{prizeMoney}}.',
    });

    expect(screen.getByTestId(ids.unknownPlaceholders)).toHaveTextContent('prizeMoney');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('refuses a field key that is a Campilot field', async () => {
    const onSubmit = renderForm({
      ...SPORTS,
      fields: [{ key: 'studentName', labelEn: 'Name', labelHi: '', required: true }],
      templateContent: '{{studentName}}',
    });

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(form.errors.keyReserved)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('sends the name, text, fields and approval chain', async () => {
    const onSubmit = renderForm({ ...SPORTS, approvalChain: [{ roleId: 'role-principal' }] });

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith({
      type: 'SPORTS_CERTIFICATE',
      name: { en: 'Sports' },
      templateContent: SPORTS.templateContent,
      fields: [{ key: 'eventName', label: { en: 'Event' }, required: true }],
      approvalChain: [{ roleId: 'role-principal' }],
    });
  });

  it('refuses the same role twice in the chain', async () => {
    const onSubmit = renderForm({
      ...SPORTS,
      approvalChain: [{ roleId: 'role-principal' }, { roleId: 'role-principal' }],
    });

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(form.errors.roleDuplicate)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows a refusal of the server in the form, in its own words', async () => {
    const onSubmit = vi.fn().mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [
          {
            message: 'raw server text',
            extensions: { code: ErrorCode.CERTIFICATE_APPROVER_ROLE_CANNOT_APPROVE },
          },
        ],
      }),
    );
    renderForm({ ...SPORTS, approvalChain: [{ roleId: 'role-clerk' }] }, onSubmit);

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText(messagesEn.templates.errors.CERTIFICATE_APPROVER_ROLE_CANNOT_APPROVE),
    ).toBeInTheDocument();
    expect(screen.queryByText('raw server text')).not.toBeInTheDocument();
  });

  it('adds and removes a field row', async () => {
    renderForm(EMPTY_TEMPLATE);

    await userEvent.click(screen.getByTestId(ids.addFieldBtn));
    expect(screen.getByTestId(ids.fieldKey(0))).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(ids.removeFieldBtn(0)));
    expect(screen.queryByTestId(ids.fieldKey(0))).not.toBeInTheDocument();
  });
});

describe('CertificateTemplatesPage', () => {
  it('is closed to a role that may not change templates', () => {
    renderWithProviders(<CertificateTemplatesPage />, {
      messages: { certificates: messagesEn },
      abilityRules: [{ action: 'read', subject: 'Certificate' }],
    });

    expect(screen.getByTestId(ids.accessDenied)).toHaveTextContent(
      messagesEn.templates.accessDenied,
    );
    expect(screen.queryByTestId(ids.newBtn)).not.toBeInTheDocument();
  });

  it('offers a new template to an institute admin', () => {
    renderWithProviders(<CertificateTemplatesPage />, { messages: { certificates: messagesEn } });

    expect(screen.getByTestId(ids.newBtn)).toBeInTheDocument();
    expect(screen.getByText(messagesEn.templates.empty)).toBeInTheDocument();
  });
});
