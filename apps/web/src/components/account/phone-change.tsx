'use client';

import { ErrorCode } from '@roviq/common-types';
import { extractGraphQLErrorCode, gql, useMutation, useQuery } from '@roviq/graphql';
import {
  Button,
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
  Skeleton,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { CircleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { OwnAccountNotice } from './own-account-notice';
import type {
  ConfirmPhoneChangeMutation,
  ConfirmPhoneChangeMutationVariables,
  MyPhoneNumberQuery,
  RequestPhoneChangeCodeMutation,
  RequestPhoneChangeCodeMutationVariables,
} from './phone-change.generated';

const { profilePhone } = testIds;

const MY_PHONE_NUMBER = gql`
  query MyPhoneNumber {
    myPhoneNumber {
      countryCode
      number
      isVerified
    }
  }
`;

const REQUEST_PHONE_CHANGE_CODE = gql`
  mutation RequestPhoneChangeCode($mobileNumber: String!) {
    requestPhoneChangeCode(mobileNumber: $mobileNumber) {
      requestId
      sentToLastDigits
    }
  }
`;

const CONFIRM_PHONE_CHANGE = gql`
  mutation ConfirmPhoneChange($requestId: String!, $code: String!) {
    confirmPhoneChange(requestId: $requestId, code: $code) {
      countryCode
      number
      isVerified
    }
  }
`;

const NUMBER_SHAPE = /^(?:\+91|91|0)?[6-9]\d{9}$/;
const CODE_SHAPE = /^\d{6}$/;

type ErrorKey =
  | 'codeInvalid'
  | 'tooSoon'
  | 'limitReached'
  | 'alreadyVerified'
  | 'verifiedElsewhere'
  | 'generic';

const ERROR_KEYS: Partial<Record<string, ErrorKey>> = {
  [ErrorCode.SIGN_IN_CODE_INVALID]: 'codeInvalid',
  [ErrorCode.SIGN_IN_CODE_TOO_SOON]: 'tooSoon',
  [ErrorCode.SIGN_IN_CODE_LIMIT_REACHED]: 'limitReached',
  [ErrorCode.PHONE_NUMBER_ALREADY_VERIFIED]: 'alreadyVerified',
  [ErrorCode.PHONE_NUMBER_VERIFIED_ELSEWHERE]: 'verifiedElsewhere',
};

/** The copy for a refused request, chosen by its error code. */
export function phoneErrorKey(code: string | null): ErrorKey {
  return (code && ERROR_KEYS[code]) || 'generic';
}

/** The sent code waiting to be typed. */
type Pending = { requestId: string; lastDigits: string };

/**
 * The person's own mobile number. A new number, or the saved one while unverified, is saved only
 * once the person types the code sent to it on WhatsApp; until then the old number stays.
 */
export function PhoneChange() {
  const t = useTranslations('profile.phones');
  const { data, loading, error, refetch } = useQuery<MyPhoneNumberQuery>(MY_PHONE_NUMBER);
  // The server refuses this query in a support session.
  const ownerOnly = extractGraphQLErrorCode(error) === ErrorCode.IMPERSONATION_OWN_ACCOUNT;
  const [requestCode, { loading: sending }] = useMutation<
    RequestPhoneChangeCodeMutation,
    RequestPhoneChangeCodeMutationVariables
  >(REQUEST_PHONE_CHANGE_CODE);
  const [confirm, { loading: confirming }] = useMutation<
    ConfirmPhoneChangeMutation,
    ConfirmPhoneChangeMutationVariables
  >(CONFIRM_PHONE_CHANGE, { refetchQueries: ['MyPhoneNumber'], awaitRefetchQueries: true });

  const saved = data?.myPhoneNumber ?? null;
  const savedText = saved ? savedNumberText(saved.countryCode, saved.number) : '';
  const [phone, setPhone] = useState('');
  const [numberError, setNumberError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);

  useEffect(() => {
    setPhone(savedText);
  }, [savedText]);

  function cancel() {
    setPending(null);
    setCode('');
    setCodeError(null);
    setNumberError(null);
    setPhone(savedText);
  }

  async function send() {
    const mobileNumber = phone.replace(/[\s()-]/g, '');
    if (!NUMBER_SHAPE.test(mobileNumber)) {
      setNumberError(t('errors.numberShape'));
      return;
    }
    try {
      const res = await requestCode({ variables: { mobileNumber } });
      const sent = res.data?.requestPhoneChangeCode;
      if (!sent) return;
      setPending({ requestId: sent.requestId, lastDigits: sent.sentToLastDigits });
      setCode('');
      setCodeError(null);
      setNumberError(null);
    } catch (err) {
      const message = t(`errors.${phoneErrorKey(extractGraphQLErrorCode(err))}`);
      if (pending) setCodeError(message);
      else setNumberError(message);
    }
  }

  async function submitCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending) return;
    if (!CODE_SHAPE.test(code)) {
      setCodeError(t('errors.codeShape'));
      return;
    }
    try {
      await confirm({ variables: { requestId: pending.requestId, code } });
      toast.success(t('saved'));
      setPending(null);
      setCode('');
    } catch (err) {
      setCodeError(t(`errors.${phoneErrorKey(extractGraphQLErrorCode(err))}`));
    }
  }

  if (loading) return <Skeleton className="h-9 w-64" data-testid={profilePhone.loading} />;
  if (ownerOnly) return <OwnAccountNotice />;
  if (error) {
    return (
      <div className="flex items-center gap-3">
        <p className="text-sm text-destructive">{t('errors.loadFailed')}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => refetch()}
          title={t('retry')}
          data-testid={profilePhone.retryBtn}
        >
          {t('retry')}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        noValidate
      >
        <FieldGroup>
          <Field data-invalid={numberError ? true : undefined}>
            <FieldLabel htmlFor="profile-phone">{t('label')}</FieldLabel>
            <Input
              id="profile-phone"
              className="max-w-64 tabular-nums"
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              placeholder="9876543210"
              value={phone}
              readOnly={pending !== null}
              onChange={(e) => {
                setPhone(e.target.value);
                setNumberError(null);
              }}
              aria-invalid={numberError ? true : undefined}
              data-testid={profilePhone.input}
            />
            <FieldDescription>{t('description')}</FieldDescription>
            {saved && !saved.isVerified && (
              <p
                className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400"
                data-testid={profilePhone.notVerified}
              >
                <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {t('notVerified')}
              </p>
            )}
            {numberError && (
              <FieldError data-testid={profilePhone.numberError}>{numberError}</FieldError>
            )}
          </Field>
        </FieldGroup>
        {!pending && (
          <div className="mt-6 flex justify-end">
            <Button
              type="submit"
              disabled={sending}
              title={t('saveTitle')}
              data-testid={profilePhone.saveBtn}
            >
              {sending ? t('sending') : t('save')}
            </Button>
          </div>
        )}
      </form>

      {pending && (
        <form onSubmit={submitCode} className="space-y-3" noValidate>
          <p className="text-sm" role="status" data-testid={profilePhone.codeSent}>
            {t('codeSent', { lastDigits: pending.lastDigits })}
          </p>
          <Field data-invalid={codeError ? true : undefined}>
            <FieldLabel htmlFor="profile-phone-code">{t('codeLabel')}</FieldLabel>
            <Input
              id="profile-phone-code"
              className="max-w-40 tracking-widest"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, ''));
                setCodeError(null);
              }}
              aria-invalid={codeError ? true : undefined}
              data-testid={profilePhone.codeInput}
            />
            <FieldDescription>{t('codeHelp')}</FieldDescription>
            {codeError && <FieldError data-testid={profilePhone.codeError}>{codeError}</FieldError>}
          </Field>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={cancel}
              title={t('cancelTitle')}
              data-testid={profilePhone.cancelBtn}
            >
              {t('cancel')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void send()}
              disabled={sending}
              title={t('sendAgain')}
              data-testid={profilePhone.resendBtn}
            >
              {t('sendAgain')}
            </Button>
            <Button
              type="submit"
              disabled={confirming}
              title={t('confirm')}
              data-testid={profilePhone.confirmBtn}
            >
              {confirming ? t('verifying') : t('confirm')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** The saved number as the person would type it: ten digits for an Indian number. */
function savedNumberText(countryCode: string, number: string): string {
  return countryCode === '+91' ? number : `${countryCode}${number}`;
}
