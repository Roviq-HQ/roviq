'use client';

import { useAuth } from '@roviq/auth';
import { extractGraphQLErrorCode, gql, useMutation } from '@roviq/graphql';
import { zodValidator } from '@roviq/i18n';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldGroup,
  setFormSubmitError,
  setServerFieldError,
  useAbility,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { recordPaymentHelp } from '@web/help/reseller-billing/record-payment.help';
import { useMemberName } from '@web/hooks/use-member-name';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { z } from 'zod';
import { useActiveTeamMembers } from '../../team/use-reseller-team';
import { useResellerBillingErrorMessage } from '../use-reseller-billing-error-message';

const { resellerBillingInvoices } = testIds;
const RECORD_PAYMENT = gql`
  mutation RecordManualPayment($invoiceId: ID!, $input: ManualPaymentInput!) {
    recordManualPayment(invoiceId: $invoiceId, input: $input) { id status }
  }
`;

/** The collector option for the person recording; sent as no collector, which the server reads so. */
const RECORDER = 'recorder';
const METHODS = ['CASH', 'CHEQUE', 'BANK_TRANSFER', 'UPI'] as const;

const paymentSchema = (amountRequired: string) =>
  z.object({
    method: z.enum(METHODS),
    amount: z.number({ error: amountRequired }).positive(amountRequired),
    receiptNumber: z.string(),
    notes: z.string(),
    collectedById: z.string(),
    collectionDate: z.string(),
  });

interface PaymentFormValues {
  method: (typeof METHODS)[number];
  /** In rupees, as typed; converted to paise on submit. */
  amount: number | undefined;
  receiptNumber: string;
  notes: string;
  collectedById: string;
  collectionDate: string;
}

interface RecordPaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoiceId: string;
  remainingPaise: number;
}

export function RecordPaymentDialog({
  open,
  onOpenChange,
  invoiceId,
  remainingPaise,
}: RecordPaymentDialogProps) {
  const t = useTranslations('billing');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{t('invoices.recordPayment.title')}</DialogTitle>
          <DialogDescription>{t('invoices.recordPayment.description')}</DialogDescription>
        </DialogHeader>
        <RecordPaymentForm
          invoiceId={invoiceId}
          remainingPaise={remainingPaise}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted with the dialog's content, so every opening starts from a new form. */
function RecordPaymentForm({
  invoiceId,
  remainingPaise,
  onClose,
}: {
  invoiceId: string;
  remainingPaise: number;
  onClose: () => void;
}) {
  const t = useTranslations('billing');
  const errorMessage = useResellerBillingErrorMessage();
  const memberName = useMemberName();
  const ability = useAbility();
  const { user } = useAuth();
  const [recordPayment] = useMutation(RECORD_PAYMENT, { refetchQueries: ['Invoices'] });
  const { members, refetch } = useActiveTeamMembers({
    skip: !ability.can('read', 'ResellerTeam'),
  });

  // The list holds at most 100 members, so the person recording may not be in it.
  const self = members.find((member) => member.userId === user?.id);
  const collectors = [
    { value: RECORDER, label: self ? memberName(self) : (user?.username ?? '') },
    ...members
      .filter((member) => member !== self)
      .map((member) => ({ value: member.id, label: memberName(member) })),
  ];

  const defaultValues: PaymentFormValues = {
    method: 'CASH',
    amount: remainingPaise / 100,
    receiptNumber: '',
    notes: '',
    collectedById: RECORDER,
    collectionDate: new Date().toISOString().split('T')[0],
  };

  const form = useAppForm({
    defaultValues,
    validators: {
      onSubmit: zodValidator(paymentSchema(t('invoices.recordPayment.amountRequired'))),
    },
    onSubmit: async ({ value, formApi }) => {
      const collectedById = value.collectedById === RECORDER ? undefined : value.collectedById;
      try {
        await recordPayment({
          variables: {
            invoiceId,
            input: {
              method: value.method,
              amountPaise: String(Math.round((value.amount ?? 0) * 100)),
              receiptNumber: value.receiptNumber || undefined,
              notes: value.notes || undefined,
              ...(value.method === 'CASH' && {
                collectionDate: value.collectionDate || undefined,
                collectedById,
              }),
            },
          },
        });
        toast.success(t('invoices.recordPayment.success'));
        onClose();
      } catch (err) {
        if (extractGraphQLErrorCode(err) === 'COLLECTOR_NOT_FOUND') {
          // Another method hides the field; its error must not stay behind and block the submit.
          setServerFieldError(formApi, 'collectedById', errorMessage(err), {
            alsoClearOnChangeOf: ['method'],
          });
          void refetch();
          return;
        }
        setFormSubmitError(formApi, {
          title: t('invoices.recordPayment.error'),
          description: errorMessage(err),
        });
      }
    },
  });

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
    >
      <FieldGroup>
        <form.AppField name="method">
          {(field) => (
            <field.SelectField
              label={t('invoices.recordPayment.method')}
              help={recordPaymentHelp.method}
              options={METHODS.map((method) => ({
                value: method,
                label: t(`invoices.recordPayment.methods.${method}`),
              }))}
              testId={resellerBillingInvoices.recordPaymentMethod}
            />
          )}
        </form.AppField>
        <form.AppField name="amount">
          {(field) => (
            <field.MoneyField
              label={t('invoices.recordPayment.amount')}
              testId={resellerBillingInvoices.recordPaymentAmount}
            />
          )}
        </form.AppField>
        <form.AppField name="receiptNumber">
          {(field) => (
            <field.TextField
              label={t('invoices.recordPayment.receiptNumber')}
              help={recordPaymentHelp.receiptNumber}
              placeholder={t('invoices.recordPayment.receiptPlaceholder')}
              testId={resellerBillingInvoices.recordPaymentReceipt}
            />
          )}
        </form.AppField>
        <form.AppField name="notes">
          {(field) => (
            <field.TextField
              label={t('invoices.recordPayment.notes')}
              placeholder={t('invoices.recordPayment.notesPlaceholder')}
              testId={resellerBillingInvoices.recordPaymentNotes}
            />
          )}
        </form.AppField>

        <form.Subscribe selector={(state) => state.values.method === 'CASH'}>
          {(isCash) =>
            isCash && (
              <>
                {members.length > 0 && user ? (
                  <form.AppField name="collectedById">
                    {(field) => (
                      <field.SelectField
                        label={t('invoices.recordPayment.collectedBy')}
                        help={recordPaymentHelp.collectedById}
                        options={collectors}
                        testId={resellerBillingInvoices.recordPaymentCollectedBy}
                      />
                    )}
                  </form.AppField>
                ) : (
                  <p
                    className="text-sm text-muted-foreground"
                    data-testid={resellerBillingInvoices.recordPaymentCollectedBySelf}
                  >
                    {t('invoices.recordPayment.collectedBySelf')}
                  </p>
                )}
                <form.AppField name="collectionDate">
                  {(field) => (
                    <field.DateField
                      label={t('invoices.recordPayment.collectionDate')}
                      help={recordPaymentHelp.collectionDate}
                      testId={resellerBillingInvoices.recordPaymentCollectionDate}
                    />
                  )}
                </form.AppField>
              </>
            )
          }
        </form.Subscribe>
      </FieldGroup>
      <form.AppForm>
        <form.SubmitError className="mt-4" />
        <DialogFooter className="mt-6">
          <form.SubmitButton
            submittingLabel={t('invoices.recordPayment.recording')}
            testId={resellerBillingInvoices.recordPaymentSubmit}
          >
            {t('invoices.recordPayment.record')}
          </form.SubmitButton>
        </DialogFooter>
      </form.AppForm>
    </form>
  );
}
