'use client';

import { ErrorCode } from '@roviq/common-types';
import { extractGraphQLErrorCode, gql, useMutation, useQuery } from '@roviq/graphql';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
  Skeleton,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { BadgeCheck, CircleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { OwnAccountNotice } from './own-account-notice';
import type {
  MyPhoneNumbersQuery,
  RequestPhoneVerificationCodeMutation,
  RequestPhoneVerificationCodeMutationVariables,
  VerifyPhoneNumberMutation,
  VerifyPhoneNumberMutationVariables,
} from './phone-verification.generated';

const { profilePhones } = testIds;

const MY_PHONE_NUMBERS = gql`
  query MyPhoneNumbers {
    myPhoneNumbers {
      id
      countryCode
      number
      isPrimary
      isVerified
    }
  }
`;

const REQUEST_PHONE_VERIFICATION_CODE = gql`
  mutation RequestPhoneVerificationCode($phoneNumberId: ID!) {
    requestPhoneVerificationCode(phoneNumberId: $phoneNumberId) {
      requestId
      sentToLastDigits
    }
  }
`;

const VERIFY_PHONE_NUMBER = gql`
  mutation VerifyPhoneNumber($phoneNumberId: ID!, $requestId: String!, $code: String!) {
    verifyPhoneNumber(phoneNumberId: $phoneNumberId, requestId: $requestId, code: $code) {
      id
      isVerified
    }
  }
`;

const CODE_SHAPE = /^\d{6}$/;

type ErrorKey =
  | 'codeInvalid'
  | 'tooSoon'
  | 'limitReached'
  | 'notFound'
  | 'alreadyVerified'
  | 'verifiedElsewhere'
  | 'generic';

const ERROR_KEYS: Partial<Record<string, ErrorKey>> = {
  [ErrorCode.SIGN_IN_CODE_INVALID]: 'codeInvalid',
  [ErrorCode.SIGN_IN_CODE_TOO_SOON]: 'tooSoon',
  [ErrorCode.SIGN_IN_CODE_LIMIT_REACHED]: 'limitReached',
  [ErrorCode.PHONE_NUMBER_NOT_FOUND]: 'notFound',
  [ErrorCode.PHONE_NUMBER_ALREADY_VERIFIED]: 'alreadyVerified',
  [ErrorCode.PHONE_NUMBER_VERIFIED_ELSEWHERE]: 'verifiedElsewhere',
};

/** The copy for a refused request, chosen by its error code. */
export function phoneErrorKey(code: string | null): ErrorKey {
  return (code && ERROR_KEYS[code]) || 'generic';
}

/** `+91 98765 43210` for a 10-digit Indian number; other numbers as stored. */
export function formatPhone(countryCode: string, number: string): string {
  return number.length === 10
    ? `${countryCode} ${number.slice(0, 5)} ${number.slice(5)}`
    : `${countryCode} ${number}`;
}

/** The step of the one number being verified. */
type Step = { phoneNumberId: string; requestId: string | null };

/**
 * The person's own mobile numbers, each verified or not. A number the person typed signs them in
 * with a code only once they verify it with a code sent to its WhatsApp.
 */
export function PhoneVerification() {
  const t = useTranslations('profile.phones');
  const { data, loading, error, refetch } = useQuery<MyPhoneNumbersQuery>(MY_PHONE_NUMBERS);
  // The server refuses this card's query in a support session.
  const ownerOnly = extractGraphQLErrorCode(error) === ErrorCode.IMPERSONATION_OWN_ACCOUNT;
  const [requestCode, { loading: sending }] = useMutation<
    RequestPhoneVerificationCodeMutation,
    RequestPhoneVerificationCodeMutationVariables
  >(REQUEST_PHONE_VERIFICATION_CODE);
  const [verify, { loading: verifying }] = useMutation<
    VerifyPhoneNumberMutation,
    VerifyPhoneNumberMutationVariables
  >(VERIFY_PHONE_NUMBER);
  const [step, setStep] = useState<Step | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);

  const phones = data?.myPhoneNumbers ?? [];

  function close() {
    setStep(null);
    setCode('');
    setCodeError(null);
  }

  /** A refusal that means the list on screen is out of date closes the step and reloads it. */
  async function settle(key: ErrorKey) {
    if (key === 'notFound' || key === 'alreadyVerified') {
      close();
      await refetch();
    }
  }

  async function send(phoneNumberId: string) {
    try {
      const res = await requestCode({ variables: { phoneNumberId } });
      const sent = res.data?.requestPhoneVerificationCode;
      if (!sent) return;
      setStep({ phoneNumberId, requestId: sent.requestId });
      setCode('');
      setCodeError(null);
      toast.success(t('codeSent', { lastDigits: sent.sentToLastDigits }));
    } catch (err) {
      const key = phoneErrorKey(extractGraphQLErrorCode(err));
      toast.error(t(`errors.${key}`));
      await settle(key);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!step?.requestId) return;
    if (!CODE_SHAPE.test(code)) {
      setCodeError(t('errors.codeShape'));
      return;
    }
    try {
      await verify({
        variables: { phoneNumberId: step.phoneNumberId, requestId: step.requestId, code },
      });
      toast.success(t('verified'));
      close();
      await refetch();
    } catch (err) {
      const key = phoneErrorKey(extractGraphQLErrorCode(err));
      setCodeError(t(`errors.${key}`));
      await settle(key);
    }
  }

  return (
    <Card data-testid={profilePhones.card}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading && <Skeleton className="h-9 w-64" data-testid={profilePhones.loading} />}
        {!loading && ownerOnly && <OwnAccountNotice />}
        {!loading && error && !ownerOnly && (
          <div className="flex items-center gap-3">
            <p className="text-sm text-destructive">{t('errors.loadFailed')}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              title={t('retry')}
              data-testid={profilePhones.retryBtn}
            >
              {t('retry')}
            </Button>
          </div>
        )}
        {data && phones.length === 0 && (
          <p className="text-sm text-muted-foreground" data-testid={profilePhones.empty}>
            {t('empty')}
          </p>
        )}
        {phones.length > 0 && (
          <ul className="space-y-3">
            {phones.map((phone) => {
              const open = step?.phoneNumberId === phone.id;
              return (
                <li
                  key={phone.id}
                  className="space-y-3 rounded-md border p-3"
                  data-testid={profilePhones.row}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium tabular-nums">
                      {formatPhone(phone.countryCode, phone.number)}
                    </span>
                    {phone.isPrimary && <Badge variant="secondary">{t('primary')}</Badge>}
                    {phone.isVerified ? (
                      <Badge
                        variant="outline"
                        className="gap-1"
                        data-testid={profilePhones.verifiedBadge}
                      >
                        <BadgeCheck aria-hidden="true" className="size-3.5 text-emerald-600" />
                        {t('statusVerified')}
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className="gap-1"
                        data-testid={profilePhones.unverifiedBadge}
                      >
                        <CircleAlert aria-hidden="true" className="size-3.5 text-amber-600" />
                        {t('statusUnverified')}
                      </Badge>
                    )}
                    {!phone.isVerified && !open && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="ms-auto"
                        onClick={() => {
                          setStep({ phoneNumberId: phone.id, requestId: null });
                          setCode('');
                          setCodeError(null);
                        }}
                        title={t('verifyTitle')}
                        data-testid={profilePhones.verifyBtn}
                      >
                        {t('verify')}
                      </Button>
                    )}
                  </div>
                  {open && step.requestId === null && (
                    <div className="space-y-3">
                      <p className="text-sm text-muted-foreground">{t('whyVerify')}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          onClick={() => send(phone.id)}
                          disabled={sending}
                          title={t('sendCode')}
                          data-testid={profilePhones.sendBtn}
                        >
                          {sending ? t('sending') : t('sendCode')}
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={close}
                          title={t('cancel')}
                          data-testid={profilePhones.cancelBtn}
                        >
                          {t('cancel')}
                        </Button>
                      </div>
                    </div>
                  )}
                  {open && step.requestId !== null && (
                    <form onSubmit={submit} className="space-y-3" noValidate>
                      <Field data-invalid={codeError ? true : undefined}>
                        <FieldLabel htmlFor={`phone-code-${phone.id}`}>{t('codeLabel')}</FieldLabel>
                        <Input
                          id={`phone-code-${phone.id}`}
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
                          data-testid={profilePhones.codeInput}
                        />
                        <FieldDescription>{t('codeHelp')}</FieldDescription>
                        {codeError && (
                          <FieldError data-testid={profilePhones.codeError}>{codeError}</FieldError>
                        )}
                      </Field>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="submit"
                          disabled={verifying}
                          title={t('confirm')}
                          data-testid={profilePhones.confirmBtn}
                        >
                          {verifying ? t('verifying') : t('confirm')}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => send(phone.id)}
                          disabled={sending}
                          title={t('sendAgain')}
                          data-testid={profilePhones.resendBtn}
                        >
                          {t('sendAgain')}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={close}
                          title={t('cancel')}
                          data-testid={profilePhones.cancelBtn}
                        >
                          {t('cancel')}
                        </Button>
                      </div>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
