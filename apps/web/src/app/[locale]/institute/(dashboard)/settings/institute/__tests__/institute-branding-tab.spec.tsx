import '@testing-library/jest-dom/vitest';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import errors from '../../../../../../../../messages/en/error.json';
import messages from '../../../../../../../../messages/en/instituteSettings.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';
import type { MyInstituteData } from '../types';

const updateBranding = vi.fn();
vi.mock('../use-institute-settings', () => ({
  useUpdateInstituteBranding: () => [updateBranding, { loading: false }],
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// Uploading is covered in branding-image-field.spec; here a picture is only removed.
vi.mock('../components/branding-image-field', () => ({
  BrandingImageField: ({
    label,
    onChange,
  }: {
    label: string;
    onChange: (value: string | null | undefined) => void;
  }) => (
    <button type="button" onClick={() => onChange(null)}>
      {`Remove ${label}`}
    </button>
  ),
}));

import { InstituteBrandingTab } from '../institute-branding-tab';

const INSTITUTE: MyInstituteData['myInstitute'] = {
  __typename: 'InstituteModel',
  group: null,
  rejection: null,
  id: 'inst-1',
  name: { en: 'Saraswati Vidya Mandir' },
  slug: 'saraswati',
  type: 'SCHOOL',
  status: 'ACTIVE',
  suspensionSource: null,
  setupStatus: 'COMPLETED',
  structureFramework: 'NEP',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  defaultLocale: 'en',
  supportedLocales: ['en'],
  settings: {},
  contact: { phones: [], emails: [] },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  version: 4,
  address: null,
  affiliations: null,
  branding: {
    __typename: 'InstituteBrandingModel',
    id: 'branding-1',
    primaryColor: '#1e40af',
    secondaryColor: '#e2e8f0',
    themeIdentifier: 'classic',
    logo: null,
    favicon: null,
    coverImage: null,
  },
  code: 'SVM-1',
  config: null,
  departments: null,
  firstAdmin: null,
  groupId: null,
  groupName: null,
  identifiers: null,
  isDemo: null,
  resellerId: null,
  resellerName: null,
};

const copy = messages.branding;

function renderTab() {
  renderWithProviders(<InstituteBrandingTab institute={INSTITUTE} loading={false} />);
}

async function changePrimaryColour(value: string) {
  const input = await screen.findByTestId('branding-primary-color-input');
  await waitFor(() => expect(input).toHaveValue('#1e40af'));
  await userEvent.clear(input);
  await userEvent.type(input, value);
}

const save = () => userEvent.click(screen.getByRole('button', { name: messages.save }));

/** The input is marked invalid and names, in `aria-describedby`, an element that shows the message. */
function expectFieldError(input: HTMLElement, message: string) {
  expect(input).toHaveAttribute('aria-invalid', 'true');
  const ids = input.getAttribute('aria-describedby')?.split(' ') ?? [];
  const described = ids.map((id) => document.getElementById(id)?.textContent ?? '');
  expect(described).toContain(message);
}

describe('InstituteBrandingTab save', () => {
  beforeEach(() => {
    updateBranding.mockReset();
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });

  it('sends the new colour and a removed logo, and keeps the pictures not touched', async () => {
    updateBranding.mockResolvedValue({ data: {} });
    renderTab();
    await changePrimaryColour('#0f766e');
    await userEvent.click(screen.getByRole('button', { name: `Remove ${copy.logo}` }));
    await save();

    await waitFor(() => expect(updateBranding).toHaveBeenCalledOnce());
    expect(updateBranding.mock.calls[0][0].variables.input).toEqual({
      logoFileId: null,
      faviconFileId: undefined,
      primaryColor: '#0f766e',
      secondaryColor: '#e2e8f0',
      themeIdentifier: 'classic',
      coverImageFileId: undefined,
    });
    expect(toast.success).toHaveBeenCalledWith(messages.saved);
  });

  it('shows a refused save inside the form, above the save button', async () => {
    updateBranding.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw', extensions: { code: 'FORBIDDEN' } }],
      }),
    );
    renderTab();
    await changePrimaryColour('#0f766e');
    await save();

    const alert = await screen.findByTestId(testIds.form.submitError);
    expect(within(alert).getByText(messages.saveFailed)).toBeInTheDocument();
    expect(within(alert).getByText(errors.FORBIDDEN)).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('shows a colour that is not #RRGGBB under the colour, and sends nothing', async () => {
    renderTab();
    await changePrimaryColour('blue');
    expect(screen.getByRole('button', { name: messages.save })).toBeEnabled();
    await save();

    const input = screen.getByTestId('branding-primary-color-input');
    await waitFor(() => expectFieldError(input, messages.validation.colorInvalid));
    expect(updateBranding).not.toHaveBeenCalled();
  });

  it('names each colour code box by what it holds', async () => {
    renderTab();
    expect(await screen.findByRole('textbox', { name: copy.primaryColorHex })).toHaveValue(
      '#1e40af',
    );
    expect(screen.getByRole('textbox', { name: copy.secondaryColorHex })).toHaveValue('#e2e8f0');
  });
});
