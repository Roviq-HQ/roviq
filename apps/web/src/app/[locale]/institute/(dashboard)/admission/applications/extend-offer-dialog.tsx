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
  setFormSubmitError,
  setServerFieldError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { applicationOfferHelp } from '@web/help/admission/application-offer.help';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { z } from 'zod';
import { admissionErrorKey } from '../admission-errors';
import { type ApplicationNode, useExtendApplicationOffer } from '../use-admission';
import { offerDeadlineDay, offerDeadlineRange } from './offer-deadline';

const { instituteAdmissionApplications } = testIds;

const extendSchema = (required: string) =>
  z.object({ acceptBy: z.string().min(1, { message: required }) });

const valuesFor = (application: ApplicationNode) => ({
  acceptBy: application.offerExpiresAt
    ? offerDeadlineDay(application.offerExpiresAt)
    : offerDeadlineRange().suggested,
});

export interface ExtendOfferDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  application: ApplicationNode | null;
}

/** Moves the deadline of an offer that is still open, earlier or later. */
export function ExtendOfferDialog({ open, onOpenChange, application }: ExtendOfferDialogProps) {
  const t = useTranslations('admission');
  if (!application) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-md"
        data-testid={instituteAdmissionApplications.extendOfferDialog}
      >
        <DialogHeader>
          <DialogTitle>{t('applications.extendDialog.title')}</DialogTitle>
          <DialogDescription>{t('applications.extendDialog.description')}</DialogDescription>
        </DialogHeader>

        <ExtendOfferForm application={application} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted with the dialog's content, so every opening starts from a new form. */
function ExtendOfferForm({
  application,
  onClose,
}: {
  application: ApplicationNode;
  onClose: () => void;
}) {
  const t = useTranslations('admission');
  const [extendOffer] = useExtendApplicationOffer();

  const form = useAppForm({
    defaultValues: valuesFor(application),
    validators: {
      onSubmit: zodValidator(extendSchema(t('applications.offer.acceptByRequired'))),
    },
    onSubmit: async ({ value, formApi }) => {
      try {
        await extendOffer({ variables: { id: application.id, acceptBy: value.acceptBy } });
        toast.success(t('applications.extendDialog.success'));
        onClose();
      } catch (err) {
        const code = extractGraphQLErrorCode(err);
        if (code === ErrorCode.OFFER_DEADLINE_INVALID) {
          setServerFieldError(formApi, 'acceptBy', t('errors.offerDeadlineInvalid'));
          return;
        }
        setFormSubmitError(formApi, {
          title: t('applications.extendDialog.error'),
          description: t(`errors.${admissionErrorKey(code)}`),
        });
      }
    },
  });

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

      <form.AppForm>
        <form.SubmitError />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            data-testid={instituteAdmissionApplications.extendOfferCancelBtn}
          >
            {t('applications.extendDialog.cancel')}
          </Button>
          <form.SubmitButton testId={instituteAdmissionApplications.extendOfferSubmitBtn}>
            {t('applications.extendDialog.confirm')}
          </form.SubmitButton>
        </DialogFooter>
      </form.AppForm>
    </form>
  );
}
