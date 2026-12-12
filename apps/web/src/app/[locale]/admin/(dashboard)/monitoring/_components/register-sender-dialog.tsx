'use client';

import {
  extractGraphQLErrorCode,
  extractGraphQLErrorDetail,
  isNetworkError,
  useMutation,
} from '@roviq/graphql';
import { zodValidator } from '@roviq/i18n';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  fieldErrorMessages,
  RadioGroup,
  RadioGroupItem,
  setFormSubmitError,
  setServerFieldError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { registerSenderHelp } from '@web/help/admin-monitoring/register-sender.help';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  AdminFindMessagingSenderNumbersDocument,
  type AdminFindMessagingSenderNumbersMutation,
  AdminRegisterMessagingSenderDocument,
} from '../_lib/notification-health.graphql.generated';

const { adminMonitoring: ids } = testIds;

/** The provider's ids are digits. */
const PROVIDER_ID = /^\d{1,32}$/;

const STEPS = ['find', 'choose', 'limits'] as const;
type Step = (typeof STEPS)[number];

const FAILURE_CODES = [
  'MESSAGING_TOKEN_INVALID',
  'MESSAGING_TOKEN_MISSING_PERMISSION',
  'MESSAGING_ACCOUNT_NOT_FOUND',
  'MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES',
  'MESSAGING_NUMBER_NOT_IN_ACCOUNT',
  'MESSAGING_NUMBER_NOT_FOUND',
  'MESSAGING_SENDER_EXISTS',
  'MESSAGING_PROVIDER_UNREACHABLE',
  'TOO_MANY_REQUESTS',
  'FORBIDDEN',
  'VALIDATION_FAILED',
] as const;
type FailureCode = (typeof FAILURE_CODES)[number];
const isFailureCode = (code: string | null): code is FailureCode =>
  FAILURE_CODES.some((known) => known === code);

type Candidate = AdminFindMessagingSenderNumbersMutation['adminFindMessagingSenderNumbers'][number];

/** What names the account when the provider does not: one number's id, or the account's own. */
const LOOKUPS = ['number', 'account'] as const;
type Lookup = (typeof LOOKUPS)[number];

interface RegisterSenderValues {
  step: Step;
  accountIdNeeded: boolean;
  lookupBy: Lookup;
  /** The id of one number, from which the provider names the account. */
  lookupNumberId: string;
  accessToken: string;
  providerAccountId: string;
  providerNumberId: string;
  dailyCap?: number;
  instituteDailyCap?: number;
}

const DEFAULT_VALUES: RegisterSenderValues = {
  step: 'find',
  accountIdNeeded: false,
  lookupBy: 'number',
  lookupNumberId: '',
  accessToken: '',
  providerAccountId: '',
  providerNumberId: '',
  dailyCap: undefined,
  instituteDailyCap: undefined,
};

/**
 * Registers the platform's WhatsApp sender: the access token finds the numbers it may use, one
 * is chosen, then the limits are set. The token lives only in this form's state and is sent with
 * `no-cache`, so it never reaches the Apollo cache; the form is reset when it closes.
 */
export function RegisterSenderDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('adminMonitoring.notifications.register');
  const [candidates, setCandidates] = React.useState<readonly Candidate[]>([]);
  const [findNumbers] = useMutation(AdminFindMessagingSenderNumbersDocument, {
    fetchPolicy: 'no-cache',
  });
  const [registerSender] = useMutation(AdminRegisterMessagingSenderDocument, {
    fetchPolicy: 'no-cache',
    refetchQueries: ['AdminMonitoringSenders'],
  });

  const schema = React.useMemo(() => {
    const messages: StepMessages = {
      tokenRequired: t('validation.tokenRequired'),
      accountIdInvalid: t('validation.accountIdInvalid'),
      numberIdInvalid: t('validation.numberIdInvalid'),
      numberRequired: t('validation.numberRequired'),
      capInvalid: t('validation.capInvalid'),
    };
    return z
      .object({
        step: z.enum(STEPS),
        accountIdNeeded: z.boolean(),
        lookupBy: z.enum(LOOKUPS),
        lookupNumberId: z.string(),
        accessToken: z.string(),
        providerAccountId: z.string(),
        providerNumberId: z.string(),
        dailyCap: z.number().optional(),
        instituteDailyCap: z.number().optional(),
      })
      .superRefine((value, ctx) => {
        for (const [path, message] of stepIssues(value, messages)) {
          ctx.addIssue({ code: 'custom', path: [path], message });
        }
      });
  }, [t]);

  const form = useAppForm({
    defaultValues: DEFAULT_VALUES,
    validators: { onChange: zodValidator(schema), onSubmit: zodValidator(schema) },
    onSubmit: async ({ value, formApi }) => {
      const chosen = candidates.find((c) => c.providerNumberId === value.providerNumberId);
      const showFailure = (err: unknown) => {
        const code = extractGraphQLErrorCode(err);
        const accountId = value.providerAccountId.trim();
        if (code === 'MESSAGING_ACCOUNT_ID_NEEDED') {
          formApi.setFieldValue('accountIdNeeded', true);
          setFormSubmitError(formApi, {
            title: t('errors.MESSAGING_ACCOUNT_ID_NEEDED.title'),
            description: t('errors.MESSAGING_ACCOUNT_ID_NEEDED.description'),
          });
          return;
        }
        if (!isFailureCode(code)) {
          const key = isNetworkError(err) ? 'network' : 'other';
          setFormSubmitError(formApi, {
            title: t(`errors.${key}.title`),
            description: t(`errors.${key}.description`),
          });
          return;
        }
        const values = {
          number: chosen?.displayNumber ?? '',
          numberId: value.lookupNumberId.trim(),
          accountId: chosen?.providerAccountId ?? accountId,
          permission: extractGraphQLErrorDetail(err, 'missingPermission') ?? t('anyPermission'),
        };
        const title = t(`errors.${code}.title`, values);
        const description = t(`errors.${code}.description`);
        const field = failedField(value, code);
        if (field) {
          setServerFieldError(formApi, field, `${title}. ${description}`);
        } else {
          setFormSubmitError(formApi, { title, description });
        }
      };

      if (value.step === 'find') {
        const accountId = value.providerAccountId.trim();
        try {
          const { data } = await findNumbers({
            variables: {
              input: {
                accessToken: value.accessToken.trim(),
                ...(value.accountIdNeeded &&
                  (value.lookupBy === 'account'
                    ? { providerAccountId: accountId }
                    : { providerNumberId: value.lookupNumberId.trim() })),
              },
            },
          });
          const found = data?.adminFindMessagingSenderNumbers ?? [];
          if (found.length === 0) {
            setFormSubmitError(formApi, {
              title: t('errors.noNumbers.title'),
              description: t('errors.noNumbers.description'),
            });
            return;
          }
          setCandidates(found);
          const open = found.filter((c) => !c.alreadyRegistered);
          formApi.setFieldValue(
            'providerNumberId',
            open.length === 1 ? open[0].providerNumberId : '',
          );
          formApi.setFieldValue('step', 'choose');
        } catch (err) {
          showFailure(err);
        }
        return;
      }

      if (value.step === 'choose') {
        formApi.setFieldValue('step', 'limits');
        return;
      }

      if (!chosen) return;
      try {
        await registerSender({
          variables: {
            input: {
              providerNumberId: chosen.providerNumberId,
              providerAccountId: chosen.providerAccountId,
              displayNumber: chosen.displayNumber,
              accessToken: value.accessToken.trim(),
              // Empty: the provider's limit for the number, decided by the server.
              dailyCap: value.dailyCap ?? null,
              instituteDailyCap: value.instituteDailyCap ?? null,
            },
          },
        });
        toast.success(t('registered', { number: chosen.displayNumber }));
        close();
      } catch (err) {
        showFailure(err);
      }
    },
  });

  function close() {
    form.reset(DEFAULT_VALUES);
    setCandidates([]);
    onClose();
  }

  function back(to: Step) {
    form.setFieldValue('step', to);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent data-testid={ids.registerSenderDialog}>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void form.handleSubmit();
          }}
          className="space-y-6"
        >
          <form.Subscribe
            selector={(state) =>
              [state.values.step, state.values.accountIdNeeded, state.values.lookupBy] as const
            }
          >
            {([step, accountIdNeeded, lookupBy]) => (
              <>
                <p className="text-xs text-muted-foreground">
                  {t('step', { step: STEPS.indexOf(step) + 1 })}
                </p>
                {step === 'find' ? (
                  <FieldGroup>
                    <form.AppField name="accessToken">
                      {(field) => (
                        <field.TextField
                          label={t('tokenLabel')}
                          description={t('tokenDescription')}
                          help={registerSenderHelp.accessToken}
                          type="password"
                          autoComplete="off"
                          required
                          testId={ids.registerSenderToken}
                        />
                      )}
                    </form.AppField>
                    {accountIdNeeded ? (
                      <>
                        {lookupBy === 'number' ? (
                          <form.AppField name="lookupNumberId">
                            {(field) => (
                              <field.TextField
                                label={t('numberIdLabel')}
                                description={t('numberIdDescription')}
                                help={registerSenderHelp.providerNumberId}
                                inputMode="numeric"
                                autoComplete="off"
                                maxLength={32}
                                required
                                testId={ids.registerSenderNumberId}
                              />
                            )}
                          </form.AppField>
                        ) : (
                          <form.AppField name="providerAccountId">
                            {(field) => (
                              <field.TextField
                                label={t('accountIdLabel')}
                                description={t('accountIdDescription')}
                                help={registerSenderHelp.providerAccountId}
                                inputMode="numeric"
                                autoComplete="off"
                                maxLength={32}
                                required
                                testId={ids.registerSenderAccountId}
                              />
                            )}
                          </form.AppField>
                        )}
                        <LookupSwitch
                          lookupBy={lookupBy}
                          onSwitch={(next) => form.setFieldValue('lookupBy', next)}
                        />
                      </>
                    ) : null}
                  </FieldGroup>
                ) : step === 'choose' ? (
                  <form.Field name="providerNumberId">
                    {(field) => (
                      <NumberChoice
                        candidates={candidates}
                        value={field.state.value}
                        errors={fieldErrorMessages(field)}
                        onChange={(next) => {
                          field.handleChange(next);
                          field.handleBlur();
                        }}
                      />
                    )}
                  </form.Field>
                ) : (
                  <FieldGroup>
                    <p className="font-mono text-sm">
                      {t('chosen', {
                        number:
                          candidates.find(
                            (c) => c.providerNumberId === form.state.values.providerNumberId,
                          )?.displayNumber ?? '',
                      })}
                    </p>
                    <form.AppField name="dailyCap">
                      {(field) => (
                        <field.NumberField
                          label={t('dailyCapLabel')}
                          description={t('dailyCapDescription')}
                          min={1}
                          step={1}
                          testId={ids.registerSenderDailyCap}
                        />
                      )}
                    </form.AppField>
                    <form.AppField name="instituteDailyCap">
                      {(field) => (
                        <field.NumberField
                          label={t('instituteCapLabel')}
                          description={t('instituteCapDescription')}
                          help={registerSenderHelp.instituteDailyCap}
                          min={1}
                          step={1}
                          testId={ids.registerSenderInstituteCap}
                        />
                      )}
                    </form.AppField>
                  </FieldGroup>
                )}
                <form.AppForm>
                  <form.SubmitError />
                  <DialogFooter>
                    {step === 'find' ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={close}
                        data-testid={ids.registerSenderCancel}
                      >
                        {t('cancel')}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => back(step === 'limits' ? 'choose' : 'find')}
                        data-testid={ids.registerSenderBack}
                      >
                        {t('back')}
                      </Button>
                    )}
                    {step === 'find' ? (
                      <form.SubmitButton
                        testId={ids.registerSenderFind}
                        submittingLabel={t('finding')}
                      >
                        {t('find')}
                      </form.SubmitButton>
                    ) : step === 'choose' ? (
                      <form.SubmitButton testId={ids.registerSenderContinue}>
                        {t('continue')}
                      </form.SubmitButton>
                    ) : (
                      <form.SubmitButton
                        testId={ids.registerSenderSubmit}
                        submittingLabel={t('registering')}
                      >
                        {t('register')}
                      </form.SubmitButton>
                    )}
                  </DialogFooter>
                </form.AppForm>
              </>
            )}
          </form.Subscribe>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The field of the Find step a refusal is about, when it is about one. */
function failedField(
  value: RegisterSenderValues,
  code: FailureCode,
): 'accessToken' | 'providerAccountId' | 'lookupNumberId' | null {
  if (value.step !== 'find') return null;
  if (code === 'MESSAGING_TOKEN_INVALID') return 'accessToken';
  if (!value.accountIdNeeded) return null;
  if (value.lookupBy === 'account' && code === 'MESSAGING_ACCOUNT_NOT_FOUND') {
    return 'providerAccountId';
  }
  if (value.lookupBy === 'number' && code === 'MESSAGING_NUMBER_NOT_FOUND') return 'lookupNumberId';
  return null;
}

/** Changes which id names the account: one number's, or the account's own. */
function LookupSwitch({
  lookupBy,
  onSwitch,
}: {
  lookupBy: Lookup;
  onSwitch: (next: Lookup) => void;
}) {
  const t = useTranslations('adminMonitoring.notifications.register');
  return (
    <Button
      type="button"
      variant="link"
      className="h-auto justify-start p-0"
      onClick={() => onSwitch(lookupBy === 'number' ? 'account' : 'number')}
      data-testid={ids.registerSenderLookupSwitch}
    >
      {lookupBy === 'number' ? t('useAccountId') : t('useNumberId')}
    </Button>
  );
}

interface StepMessages {
  tokenRequired: string;
  accountIdInvalid: string;
  numberIdInvalid: string;
  numberRequired: string;
  capInvalid: string;
}

const isCap = (value: number | undefined) =>
  value !== undefined && Number.isInteger(value) && value >= 1;

/** Only the fields of the step on screen are checked. */
function stepIssues(
  value: RegisterSenderValues,
  messages: StepMessages,
): [keyof RegisterSenderValues, string][] {
  const issues: [keyof RegisterSenderValues, string][] = [];
  if (value.step === 'find') {
    if (value.accessToken.trim() === '') issues.push(['accessToken', messages.tokenRequired]);
    if (value.accountIdNeeded && value.lookupBy === 'account') {
      if (!PROVIDER_ID.test(value.providerAccountId.trim())) {
        issues.push(['providerAccountId', messages.accountIdInvalid]);
      }
    } else if (value.accountIdNeeded && !PROVIDER_ID.test(value.lookupNumberId.trim())) {
      issues.push(['lookupNumberId', messages.numberIdInvalid]);
    }
  } else if (value.step === 'choose') {
    if (value.providerNumberId === '') issues.push(['providerNumberId', messages.numberRequired]);
  } else {
    if (value.dailyCap !== undefined && !isCap(value.dailyCap)) {
      issues.push(['dailyCap', messages.capInvalid]);
    }
    if (value.instituteDailyCap !== undefined && !isCap(value.instituteDailyCap)) {
      issues.push(['instituteDailyCap', messages.capInvalid]);
    }
  }
  return issues;
}

/** The numbers the token may use; one already registered is shown and cannot be chosen. */
function NumberChoice({
  candidates,
  value,
  errors,
  onChange,
}: {
  candidates: readonly Candidate[];
  value: string;
  errors: { message: string }[];
  onChange: (providerNumberId: string) => void;
}) {
  const t = useTranslations('adminMonitoring.notifications.register');
  const invalid = errors.length > 0;
  const allRegistered = candidates.every((c) => c.alreadyRegistered);
  return (
    <FieldSet data-invalid={invalid || undefined}>
      <FieldLegend>{t('numbersLegend')}</FieldLegend>
      <FieldDescription>{t('numbersDescription', { count: candidates.length })}</FieldDescription>
      <RadioGroup
        value={value}
        onValueChange={onChange}
        aria-invalid={invalid || undefined}
        data-testid={ids.registerSenderNumbers}
      >
        {candidates.map((candidate) => {
          const id = `register-sender-number-${candidate.providerNumberId}`;
          return (
            <Field
              key={candidate.providerNumberId}
              orientation="horizontal"
              data-disabled={candidate.alreadyRegistered || undefined}
            >
              <RadioGroupItem
                value={candidate.providerNumberId}
                id={id}
                disabled={candidate.alreadyRegistered}
                data-testid={ids.registerSenderNumber(candidate.providerNumberId)}
              />
              <FieldContent>
                <FieldLabel htmlFor={id} className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{candidate.displayNumber}</span>
                  {candidate.verifiedName ? <span>{candidate.verifiedName}</span> : null}
                  {candidate.alreadyRegistered ? (
                    <Badge variant="secondary">{t('alreadyRegistered')}</Badge>
                  ) : null}
                </FieldLabel>
                <FieldDescription>
                  {candidate.accountName
                    ? t('account', { name: candidate.accountName })
                    : t('accountUnnamed', { id: candidate.providerAccountId })}
                </FieldDescription>
              </FieldContent>
            </Field>
          );
        })}
      </RadioGroup>
      {allRegistered ? <FieldDescription>{t('allRegistered')}</FieldDescription> : null}
      {invalid ? <FieldError errors={errors} /> : null}
    </FieldSet>
  );
}
