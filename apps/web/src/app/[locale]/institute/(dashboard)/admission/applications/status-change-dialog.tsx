'use client';

import { ErrorCode, MAX_OFFER_VALIDITY_DAYS } from '@roviq/common-types';
import { extractGraphQLErrorCode } from '@roviq/graphql';
import { zodValidator } from '@roviq/i18n';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldGroup,
  setFormSubmitError,
  setServerFieldError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { applicationOfferHelp } from '@web/help/admission/application-offer.help';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  getSelectableApplicationStatuses,
  isTerminalApplicationStatus,
} from '../admission-constants';
import { admissionErrorKey } from '../admission-errors';
import { type ApplicationNode, useUpdateApplication } from '../use-admission';
import { offerDeadlineRange } from './offer-deadline';

const { instituteAdmissionApplications } = testIds;

const statusSchema = (messages: { status: string; acceptBy: string }) =>
  z
    .object({ status: z.string().min(1, { message: messages.status }), acceptBy: z.string() })
    // Any day is checked by the server; only an empty one is caught here.
    .refine((value) => value.status !== 'OFFER_MADE' || value.acceptBy !== '', {
      path: ['acceptBy'],
      message: messages.acceptBy,
    });

const emptyValues = () => ({ status: '', acceptBy: offerDeadlineRange().suggested });

export interface StatusChangeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  application: ApplicationNode | null;
}

/**
 * Status transition dialog: lists only valid next states based on the
 * client-side mirror of the server state machine. The backend is the source
 * of truth — if it rejects, we surface the error. An offer also takes its deadline.
 */
export function StatusChangeDialog({ open, onOpenChange, application }: StatusChangeDialogProps) {
  const t = useTranslations('admission');
  if (!application) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-md"
        data-testid={instituteAdmissionApplications.statusChangeDialog}
      >
        <DialogHeader>
          <DialogTitle>{t('applications.statusDialog.title')}</DialogTitle>
          <DialogDescription>{t('applications.statusDialog.description')}</DialogDescription>
        </DialogHeader>

        <StatusChangeForm application={application} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted with the dialog's content, so every opening starts from a new form. */
function StatusChangeForm({
  application,
  onClose,
}: {
  application: ApplicationNode;
  onClose: () => void;
}) {
  const t = useTranslations('admission');
  const [updateApplication] = useUpdateApplication();

  const form = useAppForm({
    defaultValues: emptyValues(),
    validators: {
      onSubmit: zodValidator(
        statusSchema({
          status: t('applications.statusDialog.statusRequired'),
          acceptBy: t('applications.offer.acceptByRequired'),
        }),
      ),
    },
    onSubmit: async ({ value, formApi }) => {
      try {
        await updateApplication({
          variables: {
            id: application.id,
            input: {
              status: value.status,
              ...(value.status === 'OFFER_MADE' && { offerAcceptBy: value.acceptBy }),
            },
          },
        });
        toast.success(t('applications.statusDialog.success'));
        onClose();
      } catch (err) {
        const code = extractGraphQLErrorCode(err);
        if (code === ErrorCode.OFFER_DEADLINE_INVALID) {
          // Another status hides the field; its error must not stay behind and block the submit.
          setServerFieldError(formApi, 'acceptBy', t('errors.offerDeadlineInvalid'), {
            alsoClearOnChangeOf: ['status'],
          });
          return;
        }
        setFormSubmitError(formApi, {
          title: t('applications.statusDialog.error'),
          description: t(`errors.${admissionErrorKey(code)}`),
        });
      }
    },
  });

  const currentStatus = application.status;
  const transitions = getSelectableApplicationStatuses(currentStatus);
  const closed = isTerminalApplicationStatus(currentStatus) || transitions.length === 0;
  const range = offerDeadlineRange();

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
    >
      {closed ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {t('applications.statusDialog.noTransitions')}
        </p>
      ) : (
        <FieldGroup>
          <form.AppField name="status">
            {(field) => (
              <field.SelectField
                label={t('applications.statusDialog.statusLabel')}
                placeholder={t('applications.statusDialog.statusLabel')}
                options={transitions.map((status) => ({
                  value: status,
                  label: t(`applicationStatuses.${status}`),
                }))}
                testId={instituteAdmissionApplications.statusChangeSelect}
              />
            )}
          </form.AppField>
          <form.Subscribe selector={(state) => state.values.status === 'OFFER_MADE'}>
            {(isOffer) =>
              isOffer && (
                <form.AppField name="acceptBy">
                  {(field) => (
                    <field.DateField
                      label={t('applications.offer.acceptByLabel')}
                      description={t('applications.offer.acceptByLimit', {
                        days: MAX_OFFER_VALIDITY_DAYS,
                      })}
                      help={applicationOfferHelp.acceptBy}
                      min={range.min}
                      max={range.max}
                      required
                      testId={instituteAdmissionApplications.offerAcceptByInput}
                    />
                  )}
                </form.AppField>
              )
            }
          </form.Subscribe>
        </FieldGroup>
      )}

      <form.AppForm>
        <form.SubmitError />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            data-testid={instituteAdmissionApplications.statusChangeCancelBtn}
          >
            {t('applications.statusDialog.cancel')}
          </Button>
          <form.SubmitButton
            disabled={closed}
            testId={instituteAdmissionApplications.statusChangeSubmitBtn}
          >
            {t('applications.statusDialog.confirm')}
          </form.SubmitButton>
        </DialogFooter>
      </form.AppForm>
    </form>
  );
}
