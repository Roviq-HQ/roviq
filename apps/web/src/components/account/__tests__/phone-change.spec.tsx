import { CombinedGraphQLErrors } from '@apollo/client/errors';
import type { MockedResponse } from '@apollo/client/testing';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../messages/en/profile.json';
import hi from '../../../../messages/hi/profile.json';
import { renderWithProviders } from '../../../__test-utils__/render-with-providers';
import { PhoneChange, phoneErrorKey } from '../phone-change';
import {
  ConfirmPhoneChangeDocument,
  MyPhoneNumberDocument,
  RequestPhoneChangeCodeDocument,
} from '../phone-change.generated';

const { profilePhone } = testIds;
const copy = en.phones;
const OLD = '9876543210';
const NEW = '9812300417';
const REQUEST_ID = '00000000-0000-7000-8000-0000000000b1';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const refusal = (code: string) =>
  new CombinedGraphQLErrors({ errors: [{ message: 'raw server text', extensions: { code } }] });

const saved = (number: string | null, isVerified = true): MockedResponse => ({
  request: { query: MyPhoneNumberDocument },
  result: {
    data: {
      myPhoneNumber: number
        ? { __typename: 'OwnPhoneNumber', countryCode: '+91', number, isVerified }
        : null,
    },
  },
});

const send = (mobileNumber: string, error?: string): MockedResponse => ({
  request: { query: RequestPhoneChangeCodeDocument, variables: { mobileNumber } },
  ...(error
    ? { error: refusal(error) }
    : {
        result: {
          data: {
            requestPhoneChangeCode: {
              __typename: 'OwnCodeRequest',
              requestId: REQUEST_ID,
              sentToLastDigits: mobileNumber.slice(-4),
            },
          },
        },
      }),
});

const confirmWith = (code: string, error?: string): MockedResponse => ({
  request: { query: ConfirmPhoneChangeDocument, variables: { requestId: REQUEST_ID, code } },
  ...(error
    ? { error: refusal(error) }
    : {
        result: {
          data: {
            confirmPhoneChange: {
              __typename: 'OwnPhoneNumber',
              countryCode: '+91',
              number: NEW,
              isVerified: true,
            },
          },
        },
      }),
});

function renderField(mocks: MockedResponse[]) {
  renderWithProviders(<PhoneChange />, { apolloMocks: mocks });
}

async function typeNumberAndSave(number: string) {
  const input = await screen.findByTestId(profilePhone.input);
  await userEvent.clear(input);
  await userEvent.type(input, number);
  await userEvent.click(screen.getByTestId(profilePhone.saveBtn));
  return input;
}

describe('PhoneChange', () => {
  beforeEach(() => {
    vi.mocked(toast.success).mockClear();
  });

  it('shows the saved verified number with no note', async () => {
    renderField([saved(OLD)]);

    expect(await screen.findByTestId(profilePhone.input)).toHaveValue(OLD);
    expect(screen.queryByTestId(profilePhone.notVerified)).not.toBeInTheDocument();
    expect(screen.getByTestId(profilePhone.saveBtn)).toBeEnabled();
  });

  it('says under the field that a saved number is not verified', async () => {
    renderField([saved(OLD, false)]);

    expect(await screen.findByTestId(profilePhone.notVerified)).toHaveTextContent(copy.notVerified);
  });

  it('starts empty for a person with no number', async () => {
    renderField([saved(null)]);

    expect(await screen.findByTestId(profilePhone.input)).toHaveValue('');
  });

  it('refuses a malformed number before calling the server', async () => {
    renderField([saved(OLD)]);

    await typeNumberAndSave('1234');

    expect(await screen.findByTestId(profilePhone.numberError)).toHaveTextContent(
      copy.errors.numberShape,
    );
    expect(screen.queryByTestId(profilePhone.codeInput)).not.toBeInTheDocument();
  });

  it('saves a new number only after the code, then shows it verified', async () => {
    renderField([saved(OLD), send(NEW), confirmWith('123456'), saved(NEW)]);

    const input = await typeNumberAndSave(NEW);

    expect(await screen.findByTestId(profilePhone.codeSent)).toHaveTextContent(
      copy.codeSent.replace('{lastDigits}', '0417'),
    );
    expect(screen.getByText(copy.codeHelp)).toBeInTheDocument();
    expect(input).toHaveAttribute('readonly');
    expect(toast.success).not.toHaveBeenCalled();

    const code = screen.getByTestId(profilePhone.codeInput);
    await userEvent.type(code, '12a34b56');
    expect(code).toHaveValue('123456');
    await userEvent.click(screen.getByTestId(profilePhone.confirmBtn));

    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.saved));
    expect(screen.queryByTestId(profilePhone.codeInput)).not.toBeInTheDocument();
    expect(screen.getByTestId(profilePhone.input)).toHaveValue(NEW);
    expect(screen.getByTestId(profilePhone.input)).not.toHaveAttribute('readonly');
  });

  it('runs the code flow for the saved unverified number sent again', async () => {
    renderField([saved(OLD, false), send(OLD)]);

    await screen.findByTestId(profilePhone.notVerified);
    await userEvent.click(screen.getByTestId(profilePhone.saveBtn));

    expect(await screen.findByTestId(profilePhone.codeInput)).toBeInTheDocument();
  });

  it('asks for all 6 digits before calling the server', async () => {
    renderField([saved(OLD), send(NEW)]);

    await typeNumberAndSave(NEW);
    await userEvent.type(await screen.findByTestId(profilePhone.codeInput), '123');
    await userEvent.click(screen.getByTestId(profilePhone.confirmBtn));

    expect(await screen.findByTestId(profilePhone.codeError)).toHaveTextContent(
      copy.errors.codeShape,
    );
  });

  it.each([
    ['SIGN_IN_CODE_INVALID', copy.errors.codeInvalid],
    ['PHONE_NUMBER_VERIFIED_ELSEWHERE', copy.errors.verifiedElsewhere],
    ['INTERNAL_SERVER_ERROR', copy.errors.generic],
  ])('shows the copy for %s under the code and keeps the step open', async (code, text) => {
    renderField([saved(OLD), send(NEW), confirmWith('654321', code)]);

    await typeNumberAndSave(NEW);
    await userEvent.type(await screen.findByTestId(profilePhone.codeInput), '654321');
    await userEvent.click(screen.getByTestId(profilePhone.confirmBtn));

    expect(await screen.findByTestId(profilePhone.codeError)).toHaveTextContent(text);
    expect(screen.queryByText('raw server text')).not.toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([
    ['SIGN_IN_CODE_TOO_SOON', copy.errors.tooSoon],
    ['SIGN_IN_CODE_LIMIT_REACHED', copy.errors.limitReached],
    ['PHONE_NUMBER_ALREADY_VERIFIED', copy.errors.alreadyVerified],
  ])('says under the number why no code was sent for %s', async (code, text) => {
    renderField([saved(OLD), send(NEW, code)]);

    await typeNumberAndSave(NEW);

    expect(await screen.findByTestId(profilePhone.numberError)).toHaveTextContent(text);
    expect(screen.queryByTestId(profilePhone.codeInput)).not.toBeInTheDocument();
  });

  it('puts the saved number back on cancel and sends nothing more', async () => {
    renderField([saved(OLD), send(NEW)]);

    const input = await typeNumberAndSave(NEW);
    await userEvent.click(await screen.findByTestId(profilePhone.cancelBtn));

    expect(screen.queryByTestId(profilePhone.codeInput)).not.toBeInTheDocument();
    expect(input).toHaveValue(OLD);
    expect(input).not.toHaveAttribute('readonly');
  });

  it('shows the owner-only notice in a support session', async () => {
    renderField([
      { request: { query: MyPhoneNumberDocument }, error: refusal('IMPERSONATION_OWN_ACCOUNT') },
    ]);

    expect(await screen.findByTestId(testIds.ownAccountNotice.notice)).toBeInTheDocument();
    expect(screen.queryByTestId(profilePhone.input)).not.toBeInTheDocument();
  });
});

describe('phoneErrorKey', () => {
  it('gives every key copy in English and Hindi', () => {
    for (const code of [
      'SIGN_IN_CODE_INVALID',
      'SIGN_IN_CODE_TOO_SOON',
      'SIGN_IN_CODE_LIMIT_REACHED',
      'PHONE_NUMBER_ALREADY_VERIFIED',
      'PHONE_NUMBER_VERIFIED_ELSEWHERE',
      'SOMETHING_ELSE',
      null,
    ]) {
      const key = phoneErrorKey(code);
      expect(en.phones.errors[key]).toBeTruthy();
      expect(hi.phones.errors[key]).toBeTruthy();
    }
  });
});
