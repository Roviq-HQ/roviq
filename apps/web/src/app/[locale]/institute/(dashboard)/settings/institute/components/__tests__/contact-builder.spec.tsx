import '@testing-library/jest-dom/vitest';
import { zodValidator } from '@roviq/i18n';
import { useAppForm } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../../../messages/en/instituteSettings.json';
import { renderWithProviders } from '../../../../../../../../__test-utils__/render-with-providers';
import { buildInstituteInfoSchema, type InstituteInfoFormValues } from '../../schemas';
import { ContactBuilder } from '../contact-builder';

const copy = messages.info;
const v = messages.validation;
type Contact = InstituteInfoFormValues['contact'];

const OFFICE = {
  countryCode: '+91',
  number: '9876543210',
  isPrimary: true,
  isWhatsappEnabled: true,
  label: 'Office',
};

function Harness({ contact, onSubmit }: { contact: Contact; onSubmit: (c: Contact) => void }) {
  const t = useTranslations('instituteSettings');
  const schema = useMemo(() => buildInstituteInfoSchema(t, 'en').pick({ contact: true }), [t]);
  const form = useAppForm({
    defaultValues: { contact },
    validators: { onChange: zodValidator(schema), onSubmit: zodValidator(schema) },
    onSubmit: ({ value }) => onSubmit(schema.parse(value).contact),
  });
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <ContactBuilder form={form} fields="contact" />
      <button type="submit">Submit harness</button>
    </form>
  );
}

function setup(contact: Contact = { phones: [OFFICE], emails: [] }) {
  const onSubmit = vi.fn();
  renderWithProviders(<Harness contact={contact} onSubmit={onSubmit} />);
  return onSubmit;
}

const submit = () => userEvent.click(screen.getByRole('button', { name: 'Submit harness' }));
const phoneInputs = () => screen.getAllByLabelText(copy.phoneNumber);
const emailInputs = () => screen.getAllByLabelText(copy.emailAddress);

async function submitted(onSubmit: ReturnType<typeof setup>): Promise<Contact> {
  await submit();
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  return onSubmit.mock.calls[0][0];
}

describe('ContactBuilder test ids', () => {
  it('marks each phone and e-mail input with its registry id, by position', async () => {
    setup({ phones: [OFFICE, { ...OFFICE, number: '9123456780', isPrimary: false }], emails: [] });
    await userEvent.click(screen.getByRole('button', { name: copy.addEmail }));

    expect(screen.getByTestId(testIds.instituteSettings.contactPhone(0))).toBe(phoneInputs()[0]);
    expect(screen.getByTestId(testIds.instituteSettings.contactPhone(1))).toBe(phoneInputs()[1]);
    expect(screen.getByTestId(testIds.instituteSettings.contactEmail(0))).toBe(emailInputs()[0]);
  });
});

describe('ContactBuilder phones', () => {
  it('edits a phone number', async () => {
    const onSubmit = setup();
    await userEvent.clear(phoneInputs()[0]);
    await userEvent.type(phoneInputs()[0], '9123456780');

    expect((await submitted(onSubmit)).phones).toEqual([{ ...OFFICE, number: '9123456780' }]);
  });

  it('adds a phone that is neither primary nor on WhatsApp', async () => {
    const onSubmit = setup();
    await userEvent.click(screen.getByRole('button', { name: copy.addPhone }));
    await userEvent.type(phoneInputs()[1], '9000000001');

    expect((await submitted(onSubmit)).phones).toEqual([
      OFFICE,
      {
        countryCode: '+91',
        number: '9000000001',
        isPrimary: false,
        isWhatsappEnabled: false,
        label: '',
      },
    ]);
  });

  it('keeps the only phone and removes another', async () => {
    const onSubmit = setup();
    expect(screen.getByRole('button', { name: copy.removePhone })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: copy.addPhone }));
    const removeButtons = screen.getAllByRole('button', { name: copy.removePhone });
    expect(removeButtons[1]).toBeEnabled();
    await userEvent.click(removeButtons[1]);

    expect(phoneInputs()).toHaveLength(1);
    expect((await submitted(onSubmit)).phones).toEqual([OFFICE]);
  });

  it('moves the primary flag to the phone picked', async () => {
    const onSubmit = setup({
      phones: [
        OFFICE,
        { ...OFFICE, number: '9000000001', isWhatsappEnabled: false, isPrimary: false },
      ],
      emails: [],
    });
    const primary = screen.getAllByRole('checkbox', { name: copy.isPrimary });
    await userEvent.click(primary[1]);

    expect(primary[0]).not.toBeChecked();
    expect(primary[1]).toBeChecked();
    const { phones } = await submitted(onSubmit);
    expect(phones.map((phone) => phone.isPrimary)).toEqual([false, true]);
  });

  it('turns WhatsApp on and off per phone', async () => {
    const onSubmit = setup({
      phones: [
        OFFICE,
        { ...OFFICE, number: '9000000001', isWhatsappEnabled: false, isPrimary: false },
      ],
      emails: [],
    });
    await userEvent.click(screen.getAllByRole('switch', { name: copy.isWhatsappEnabled })[1]);

    const { phones } = await submitted(onSubmit);
    expect(phones.map((phone) => phone.isWhatsappEnabled)).toEqual([true, true]);
  });
});

describe('ContactBuilder e-mails', () => {
  it('adds, edits and marks an e-mail primary', async () => {
    const onSubmit = setup();
    await userEvent.click(screen.getByRole('button', { name: copy.addEmail }));
    await userEvent.type(emailInputs()[0], 'office@saraswati.test');
    // Phones and e-mails share the "Label" and "Primary" labels; the phone's come first.
    await userEvent.type(screen.getAllByLabelText(copy.emailLabel)[1], 'Admissions');
    await userEvent.click(screen.getAllByRole('checkbox', { name: copy.emailIsPrimary })[1]);

    expect((await submitted(onSubmit)).emails).toEqual([
      { address: 'office@saraswati.test', isPrimary: true, label: 'Admissions' },
    ]);
  });

  it('removes an e-mail', async () => {
    const onSubmit = setup({
      phones: [OFFICE],
      emails: [{ address: 'office@saraswati.test', isPrimary: true, label: '' }],
    });
    await userEvent.click(screen.getByRole('button', { name: copy.removeEmail }));

    expect(screen.queryByLabelText(copy.emailAddress)).not.toBeInTheDocument();
    expect((await submitted(onSubmit)).emails).toEqual([]);
  });
});

describe('ContactBuilder validation', () => {
  it('refuses a phone number that is not ten digits', async () => {
    const onSubmit = setup();
    await userEvent.clear(phoneInputs()[0]);
    await userEvent.type(phoneInputs()[0], '98765');
    await submit();

    expect(await screen.findByText(v.phoneDigits)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('refuses an e-mail address that is not one', async () => {
    const onSubmit = setup({
      phones: [OFFICE],
      emails: [{ address: 'office@', isPrimary: false, label: '' }],
    });
    await submit();

    expect(await screen.findByText(v.emailInvalid)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each([
    ['no phone', [], v.phoneRequired],
    ['no primary phone', [{ ...OFFICE, isPrimary: false }], v.primaryPhoneMissing],
    ['two primary phones', [OFFICE, { ...OFFICE, number: '9000000001' }], v.primaryPhoneMany],
    ['no phone on WhatsApp', [{ ...OFFICE, isWhatsappEnabled: false }], v.whatsappMissing],
  ] as const)('refuses %s', async (_case, phones, message) => {
    const onSubmit = setup({ phones: [...phones], emails: [] });
    await submit();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
