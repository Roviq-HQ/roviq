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
import { formatPhone, PhoneVerification, phoneErrorKey } from '../phone-verification';
import {
  MyPhoneNumbersDocument,
  RequestPhoneVerificationCodeDocument,
  VerifyPhoneNumberDocument,
} from '../phone-verification.generated';

const { profilePhones } = testIds;
const copy = en.phones;
const PHONE_ID = '00000000-0000-7000-8000-0000000000a1';
const REQUEST_ID = '00000000-0000-7000-8000-0000000000b1';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const phones = (isVerified: boolean): MockedResponse => ({
  request: { query: MyPhoneNumbersDocument },
  result: {
    data: {
      myPhoneNumbers: [
        {
          __typename: 'OwnPhoneNumber',
          id: PHONE_ID,
          countryCode: '+91',
          number: '9876543210',
          isPrimary: true,
          isVerified,
        },
      ],
    },
  },
});
const sendOk: MockedResponse = {
  request: { query: RequestPhoneVerificationCodeDocument, variables: { phoneNumberId: PHONE_ID } },
  result: {
    data: {
      requestPhoneVerificationCode: {
        __typename: 'OwnCodeRequest',
        requestId: REQUEST_ID,
        sentToLastDigits: '3210',
      },
    },
  },
};
const refusal = (code: string) =>
  new CombinedGraphQLErrors({ errors: [{ message: 'raw server text', extensions: { code } }] });
const verifyWith = (
  code: string,
  outcome: { isVerified: true } | { error: string },
): MockedResponse => ({
  request: {
    query: VerifyPhoneNumberDocument,
    variables: { phoneNumberId: PHONE_ID, requestId: REQUEST_ID, code },
  },
  ...('error' in outcome
    ? { error: refusal(outcome.error) }
    : {
        result: {
          data: {
            verifyPhoneNumber: { __typename: 'OwnPhoneNumber', id: PHONE_ID, isVerified: true },
          },
        },
      }),
});

function renderCard(mocks: MockedResponse[]) {
  renderWithProviders(<PhoneVerification />, { apolloMocks: mocks });
}

async function openCodeStep() {
  await userEvent.click(await screen.findByTestId(profilePhones.verifyBtn));
  expect(screen.getByText(copy.whyVerify)).toBeInTheDocument();
  await userEvent.click(screen.getByTestId(profilePhones.sendBtn));
  return screen.findByTestId(profilePhones.codeInput);
}

describe('PhoneVerification', () => {
  beforeEach(() => {
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });

  it('shows a verified number with nothing to do', async () => {
    renderCard([phones(true)]);

    expect(await screen.findByTestId(profilePhones.verifiedBadge)).toHaveTextContent(
      copy.statusVerified,
    );
    expect(screen.getByTestId(profilePhones.row)).toHaveTextContent('+91 98765 43210');
    expect(screen.queryByTestId(profilePhones.verifyBtn)).not.toBeInTheDocument();
  });

  it('sends a code, verifies it and then shows the number as verified', async () => {
    renderCard([phones(false), sendOk, verifyWith('123456', { isVerified: true }), phones(true)]);

    expect(await screen.findByTestId(profilePhones.unverifiedBadge)).toHaveTextContent(
      copy.statusUnverified,
    );
    const input = await openCodeStep();
    expect(toast.success).toHaveBeenCalledWith(copy.codeSent.replace('{lastDigits}', '3210'));
    // The help says where the code arrives, under the input.
    expect(screen.getByText(copy.codeHelp)).toBeInTheDocument();
    await userEvent.type(input, '12a34b56');
    expect(input).toHaveValue('123456');
    await userEvent.click(screen.getByTestId(profilePhones.confirmBtn));

    expect(await screen.findByTestId(profilePhones.verifiedBadge)).toBeInTheDocument();
    expect(screen.queryByTestId(profilePhones.codeInput)).not.toBeInTheDocument();
    expect(toast.success).toHaveBeenLastCalledWith(copy.verified);
  });

  it('asks for all 6 digits before calling the server', async () => {
    renderCard([phones(false), sendOk]);

    const input = await openCodeStep();
    await userEvent.type(input, '123');
    await userEvent.click(screen.getByTestId(profilePhones.confirmBtn));

    expect(await screen.findByTestId(profilePhones.codeError)).toHaveTextContent(
      copy.errors.codeShape,
    );
  });

  it.each([
    ['SIGN_IN_CODE_INVALID', copy.errors.codeInvalid],
    ['PHONE_NUMBER_VERIFIED_ELSEWHERE', copy.errors.verifiedElsewhere],
    ['INTERNAL_SERVER_ERROR', copy.errors.generic],
  ])('shows the copy for %s under the code, not the server text', async (code, text) => {
    renderCard([phones(false), sendOk, verifyWith('654321', { error: code })]);

    const input = await openCodeStep();
    await userEvent.type(input, '654321');
    await userEvent.click(screen.getByTestId(profilePhones.confirmBtn));

    expect(await screen.findByTestId(profilePhones.codeError)).toHaveTextContent(text);
    expect(screen.queryByText('raw server text')).not.toBeInTheDocument();
  });

  it.each([
    ['SIGN_IN_CODE_TOO_SOON', copy.errors.tooSoon],
    ['SIGN_IN_CODE_LIMIT_REACHED', copy.errors.limitReached],
  ])('says why no code was sent for %s', async (code, text) => {
    renderCard([
      phones(false),
      {
        request: {
          query: RequestPhoneVerificationCodeDocument,
          variables: { phoneNumberId: PHONE_ID },
        },
        error: refusal(code),
      },
    ]);

    await userEvent.click(await screen.findByTestId(profilePhones.verifyBtn));
    await userEvent.click(screen.getByTestId(profilePhones.sendBtn));

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(text));
    expect(screen.queryByTestId(profilePhones.codeInput)).not.toBeInTheDocument();
  });

  it('closes the step without sending anything on cancel', async () => {
    renderCard([phones(false)]);

    await userEvent.click(await screen.findByTestId(profilePhones.verifyBtn));
    await userEvent.click(screen.getByTestId(profilePhones.cancelBtn));

    expect(screen.queryByTestId(profilePhones.sendBtn)).not.toBeInTheDocument();
    expect(screen.getByTestId(profilePhones.verifyBtn)).toBeInTheDocument();
  });

  it('shows the owner-only notice in a support session', async () => {
    renderCard([
      { request: { query: MyPhoneNumbersDocument }, error: refusal('IMPERSONATION_OWN_ACCOUNT') },
    ]);

    expect(await screen.findByTestId(testIds.ownAccountNotice.notice)).toBeInTheDocument();
    expect(screen.queryByTestId(profilePhones.row)).not.toBeInTheDocument();
  });
});

describe('phoneErrorKey', () => {
  it('gives every key copy in English and Hindi', () => {
    for (const code of [
      'SIGN_IN_CODE_INVALID',
      'SIGN_IN_CODE_TOO_SOON',
      'SIGN_IN_CODE_LIMIT_REACHED',
      'PHONE_NUMBER_NOT_FOUND',
      'PHONE_NUMBER_ALREADY_VERIFIED',
      'PHONE_NUMBER_VERIFIED_ELSEWHERE',
      'SOMETHING_ELSE',
      null,
    ]) {
      const key = phoneErrorKey(code);
      expect(en.phones.errors[key]).toBeTruthy();
      expect(hi.phones.errors[key]).toBeTruthy();
    }
    expect(phoneErrorKey(null)).toBe('generic');
  });
});

describe('formatPhone', () => {
  it('groups a 10-digit Indian number and leaves others as stored', () => {
    expect(formatPhone('+91', '9876543210')).toBe('+91 98765 43210');
    expect(formatPhone('+1', '5551234')).toBe('+1 5551234');
  });
});
