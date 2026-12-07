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

const updateInfo = vi.fn();
vi.mock('../use-institute-settings', () => ({
  useUpdateInstituteInfo: () => [updateInfo, { loading: false }],
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { InstituteInfoTab } from '../institute-info-tab';

const PHONE = {
  __typename: 'InstitutePhoneObject' as const,
  countryCode: '+91',
  number: '9876543210',
  isPrimary: true,
  isWhatsappEnabled: true,
  label: 'Office',
};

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
  contact: { __typename: 'InstituteContactObject', phones: [PHONE], emails: [] },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  version: 4,
  address: {
    __typename: 'InstituteAddressObject',
    line1: '12 MG Road',
    line2: null,
    line3: null,
    city: 'Gurgaon',
    district: 'Gurgaon',
    state: 'HARYANA',
    postalCode: '122001',
    country: 'IN',
    coordinates: null,
  },
  affiliations: null,
  branding: null,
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

const copy = messages.info;
const v = messages.validation;

function renderTab(institute: MyInstituteData['myInstitute'] = INSTITUTE) {
  renderWithProviders(<InstituteInfoTab institute={institute} loading={false} refetch={vi.fn()} />);
}

/** The input is marked invalid and names, in `aria-describedby`, an element that shows the message. */
function expectFieldError(input: HTMLElement, message: string) {
  expect(input).toHaveAttribute('aria-invalid', 'true');
  const ids = input.getAttribute('aria-describedby')?.split(' ') ?? [];
  const described = ids.map((id) => document.getElementById(id)?.textContent ?? '');
  expect(described).toContain(message);
}

async function pressSave() {
  const save = screen.getByRole('button', { name: messages.save });
  expect(save).toBeEnabled();
  await userEvent.click(save);
}

/** The phone numbers group, where rules about the whole list are shown. */
function phonesGroup() {
  const group = screen.getByText(copy.phones).closest('fieldset');
  if (!group) throw new Error('phone numbers group not found');
  return within(group);
}

async function changePhone(number: string) {
  const phone = await screen.findByLabelText(copy.phoneNumber);
  await waitFor(() => expect(phone).toHaveValue('9876543210'));
  await userEvent.clear(phone);
  await userEvent.type(phone, number);
  await userEvent.click(screen.getByRole('button', { name: messages.save }));
}

describe('InstituteInfoTab save', () => {
  beforeEach(() => {
    updateInfo.mockReset();
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });

  it('sends the changed phone with the rest of the form and the version it was read at', async () => {
    updateInfo.mockResolvedValue({ data: {} });
    renderTab();
    await changePhone('9123456780');

    await waitFor(() => expect(updateInfo).toHaveBeenCalledOnce());
    const { input } = updateInfo.mock.calls[0][0].variables;
    expect(JSON.stringify(input)).not.toContain('__typename');
    expect(input).toEqual({
      version: 4,
      name: { en: 'Saraswati Vidya Mandir' },
      contact: {
        phones: [
          {
            countryCode: '+91',
            number: '9123456780',
            isPrimary: true,
            isWhatsappEnabled: true,
            label: 'Office',
          },
        ],
        emails: [],
      },
      address: {
        line1: '12 MG Road',
        line2: '',
        line3: '',
        city: 'Gurgaon',
        district: 'Gurgaon',
        state: 'HARYANA',
        postalCode: '122001',
        country: 'IN',
      },
    });
    expect(toast.success).toHaveBeenCalledWith(messages.saved);
  });

  it('shows a refused save inside the form, above the save button', async () => {
    updateInfo.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw', extensions: { code: 'VALIDATION_FAILED' } }],
      }),
    );
    renderTab();
    await changePhone('9123456780');

    const alert = await screen.findByTestId(testIds.form.submitError);
    expect(within(alert).getByText(messages.saveFailed)).toBeInTheDocument();
    expect(within(alert).getByText(errors.VALIDATION_FAILED)).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('asks to refresh when someone else saved first', async () => {
    updateInfo.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw', extensions: { code: 'CONCURRENT_MODIFICATION' } }],
      }),
    );
    renderTab();
    await changePhone('9123456780');

    expect(await screen.findByText(messages.refreshToSeeLatest)).toBeInTheDocument();
    expect(screen.getByTestId(testIds.instituteSettings.infoRefreshBtn)).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  describe('a broken rule shows its message where it applies, and nothing is sent', () => {
    it('phone label over 50 characters', async () => {
      renderTab();
      const [label] = await screen.findAllByLabelText(copy.phoneLabel);
      await waitFor(() => expect(label).toHaveValue('Office'));
      await userEvent.clear(label);
      await userEvent.type(label, 'L'.repeat(80));
      await pressSave();

      await waitFor(() =>
        expectFieldError(label, messages.validation.labelTooLong.replace('{max}', '50')),
      );
      expect(updateInfo).not.toHaveBeenCalled();
    });

    it('e-mail label over 50 characters', async () => {
      renderTab();
      await userEvent.click(await screen.findByRole('button', { name: copy.addEmail }));
      await userEvent.type(screen.getByLabelText(copy.emailAddress), 'office@saraswati.test');
      const label = screen.getAllByLabelText(copy.emailLabel)[1];
      await userEvent.type(label, 'L'.repeat(80));
      await pressSave();

      await waitFor(() =>
        expectFieldError(label, messages.validation.labelTooLong.replace('{max}', '50')),
      );
      expect(updateInfo).not.toHaveBeenCalled();
    });

    it('phone number that is not 10 digits', async () => {
      renderTab();
      const phone = await screen.findByLabelText(copy.phoneNumber);
      await waitFor(() => expect(phone).toHaveValue('9876543210'));
      await userEvent.clear(phone);
      await userEvent.type(phone, '98765');
      await pressSave();

      await waitFor(() => expectFieldError(phone, v.phoneDigits));
      expect(updateInfo).not.toHaveBeenCalled();
    });

    it('e-mail address that is not an address', async () => {
      renderTab();
      await userEvent.click(await screen.findByRole('button', { name: copy.addEmail }));
      const address = screen.getByLabelText(copy.emailAddress);
      await userEvent.type(address, 'not-an-address');
      await pressSave();

      await waitFor(() => expectFieldError(address, v.emailInvalid));
      expect(updateInfo).not.toHaveBeenCalled();
    });

    it('no phone with WhatsApp, shown on the phone numbers group', async () => {
      renderTab();
      const whatsapp = await screen.findByRole('switch', { name: copy.isWhatsappEnabled });
      await waitFor(() => expect(whatsapp).toBeChecked());
      await userEvent.click(whatsapp);
      await pressSave();

      expect(await phonesGroup().findByText(v.whatsappMissing)).toBeInTheDocument();
      expect(updateInfo).not.toHaveBeenCalled();
    });

    it('no primary phone, shown on the phone numbers group', async () => {
      renderTab({
        ...INSTITUTE,
        contact: { ...INSTITUTE.contact, phones: [{ ...PHONE, isPrimary: false }] },
      });
      const [label] = await screen.findAllByLabelText(copy.phoneLabel);
      await waitFor(() => expect(label).toHaveValue('Office'));
      await userEvent.type(label, ' 2');
      await pressSave();

      expect(await phonesGroup().findByText(v.primaryPhoneMissing)).toBeInTheDocument();
      expect(updateInfo).not.toHaveBeenCalled();
    });

    it('latitude and longitude out of range', async () => {
      renderTab();
      const lat = await screen.findByLabelText(copy.latitude);
      const lng = screen.getByLabelText(copy.longitude);
      await userEvent.type(lat, '91');
      await userEvent.type(lng, '-181');
      await pressSave();

      await waitFor(() => expectFieldError(lat, v.addressLatitudeRange));
      expectFieldError(lng, v.addressLongitudeRange);
      expect(updateInfo).not.toHaveBeenCalled();
    });

    it('address line 1 left empty', async () => {
      renderTab();
      const line1 = await screen.findByLabelText(copy.line1);
      await waitFor(() => expect(line1).toHaveValue('12 MG Road'));
      await userEvent.clear(line1);
      await pressSave();

      await waitFor(() => expectFieldError(line1, messages.validation.addressLine1Required));
      expect(updateInfo).not.toHaveBeenCalled();
    });
  });
});
