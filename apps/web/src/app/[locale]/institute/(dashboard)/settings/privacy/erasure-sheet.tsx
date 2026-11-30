'use client';

import { useAuth } from '@roviq/auth';
import {
  ERASURE_REJECTION_REASON_LENGTH,
  grievanceTextProblem,
  normalizeGrievanceText,
} from '@roviq/common-types';
import { useMutation, useQuery } from '@roviq/graphql';
import { zodValidator } from '@roviq/i18n';
import {
  Alert,
  AlertDescription,
  Button,
  Can,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FieldGroup,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  setFormSubmitError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  ErasurePreview,
  ErasureReport,
  ErasureStatus,
  ErasureText,
  FixedItems,
  LoadError,
  useErasureFormat,
} from './erasure-parts';
import {
  APPROVE_DATA_ERASURE,
  DATA_ERASURE_REQUEST,
  DATA_ERASURE_REQUESTS,
  type ErasureRequest,
  REJECT_DATA_ERASURE,
  RETRY_DATA_ERASURE,
} from './erasure-queries';
import type {
  ApproveDataErasureRequestMutation,
  ApproveDataErasureRequestMutationVariables,
  DataErasureRequestQuery,
  DataErasureRequestQueryVariables,
  RejectDataErasureRequestMutation,
  RejectDataErasureRequestMutationVariables,
  RetryDataErasureRequestMutation,
  RetryDataErasureRequestMutationVariables,
} from './erasure-queries.generated';
import { WithdrawButton } from './my-erasure-card';

const ids = testIds.instituteDataErasure;
const POLL_MS = 3000;
// The list is filtered by status; its rows update from the mutation's answer by themselves.
const REFETCH = { refetchQueries: [DATA_ERASURE_REQUESTS] };

/** Reads the request by itself, so it stays open when a step moves it out of the list's filter. */
export function ErasureSheet({
  id,
  executionEnabled,
  onClose,
}: {
  id: string | null;
  executionEnabled: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('dataErasure');
  const errorCopy = useErrorCopy();
  const { data, error, refetch, startPolling, stopPolling } = useQuery<
    DataErasureRequestQuery,
    DataErasureRequestQueryVariables
  >(DATA_ERASURE_REQUEST, {
    variables: { id: id ?? '' },
    skip: id === null,
    fetchPolicy: 'cache-and-network',
  });
  const request = data?.dataErasureRequest;
  const running =
    executionEnabled && (request?.status === 'APPROVED' || request?.status === 'IN_PROGRESS');

  useEffect(() => {
    if (id === null || !running) return;
    startPolling(POLL_MS);
    return stopPolling;
  }, [id, running, startPolling, stopPolling]);

  return (
    <Sheet open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl" data-testid={ids.sheet}>
        {request ? (
          <Detail key={request.id} request={request} executionEnabled={executionEnabled} />
        ) : (
          <>
            <SheetHeader>
              <SheetTitle>{t('list.title')}</SheetTitle>
              <SheetDescription>
                {error ? t('list.description') : t('sheet.loading')}
              </SheetDescription>
            </SheetHeader>
            <div className="px-4">
              {error ? (
                <LoadError
                  text={errorCopy(error)}
                  testId={ids.sheetError}
                  onRetry={() => void refetch()}
                />
              ) : (
                <Skeleton className="h-40 w-full" aria-busy="true" />
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Detail({
  request,
  executionEnabled,
}: {
  request: ErasureRequest;
  executionEnabled: boolean;
}) {
  const t = useTranslations('dataErasure');
  const { day, person } = useErasureFormat();
  // The server refuses every decision in an impersonation session.
  const { isImpersonated } = useAuth();
  const name = person(request.student);
  const open = request.status === 'PENDING';

  return (
    <>
      <SheetHeader>
        <SheetTitle>
          {name}
          {request.student?.admissionNumber && ` · ${request.student.admissionNumber}`}
        </SheetTitle>
        <SheetDescription>
          {t(`channels.${request.channel}`)} ·{' '}
          {t('requestedOn', { date: day(request.requestedAt) })}
          {request.completedAt && ` · ${t('completedOn', { date: day(request.completedAt) })}`}
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-6 px-4 pb-24">
        <div className="space-y-2">
          <ErasureStatus status={request.status} overdue={request.overdue} />
          <p className="text-sm text-muted-foreground">
            {[
              open && t('answerBy', { date: day(request.dueAt) }),
              request.requestedBy && t('sheet.requestedBy', { name: person(request.requestedBy) }),
              request.guardian && t('sheet.guardian', { name: person(request.guardian) }),
              request.decidedAt &&
                t('sheet.decidedBy', {
                  date: day(request.decidedAt),
                  name: person(request.decidedBy),
                }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {request.note && <ErasureText>{request.note}</ErasureText>}
        {request.rejectionReason && (
          <div className="space-y-1 rounded-md bg-muted p-3">
            <p className="text-xs font-semibold">{t('mine.rejectedBecause')}</p>
            <ErasureText>{request.rejectionReason}</ErasureText>
          </div>
        )}
        {request.status === 'FAILED' && <Failure code={request.failureCode} />}
        {request.status === 'APPROVED' && <p className="text-sm">{t('sheet.waiting')}</p>}
        {open && (
          <div className="space-y-2">
            <p className="text-sm font-semibold">{t('preview.title')}</p>
            <ErasurePreview studentProfileId={request.studentProfileId} staff />
          </div>
        )}
        {request.status !== 'COMPLETED' &&
          request.eraseItems &&
          request.studentState &&
          request.policyVersion != null && (
            <FixedItems
              items={request.eraseItems}
              state={request.studentState}
              version={request.policyVersion}
            />
          )}
        {request.status === 'COMPLETED' && request.report && (
          <ErasureReport report={request.report} />
        )}
        {isImpersonated ? (
          <p className="text-sm" data-testid={ids.impersonated}>
            {t('impersonated')}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {open && (
              <Can I="approve" a="DataErasureRequest">
                <ApproveButton request={request} enabled={executionEnabled} />
              </Can>
            )}
            {open && (
              <Can I="reject" a="DataErasureRequest">
                <RejectButton id={request.id} />
              </Can>
            )}
            {(request.status === 'FAILED' || request.status === 'APPROVED') && (
              <Can I="approve" a="DataErasureRequest">
                <RetryButton request={request} enabled={executionEnabled} />
              </Can>
            )}
            {request.canWithdraw && <WithdrawButton request={request} name={name} />}
          </div>
        )}
        {open && !executionEnabled && !isImpersonated && (
          <Can I="approve" a="DataErasureRequest">
            <p className="text-sm text-muted-foreground">{t('off.approveHint')}</p>
          </Can>
        )}
      </div>
    </>
  );
}

const FAILURES = ['ERASE_FAILED', 'FILE_IN_USE', 'FILE_NOT_REMOVED', 'NOT_COMPLETED'] as const;

function Failure({ code }: { code: string | null | undefined }) {
  const t = useTranslations('dataErasure');
  const known = FAILURES.find((failure) => failure === code) ?? 'other';
  return (
    <Alert variant="destructive" data-testid={ids.failure}>
      <AlertTriangle aria-hidden="true" />
      <AlertDescription>{t(`sheet.failures.${known}`)}</AlertDescription>
    </Alert>
  );
}

function ApproveButton({ request, enabled }: { request: ErasureRequest; enabled: boolean }) {
  const t = useTranslations('dataErasure');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="destructive"
        title={enabled ? t('sheet.approve') : t('off.approveHint')}
        disabled={!enabled}
        onClick={() => setOpen(true)}
        data-testid={ids.approveBtn}
      >
        {t('sheet.approve')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent data-testid={ids.approveDialog}>
          <DialogHeader>
            <DialogTitle>{t('sheet.approveTitle')}</DialogTitle>
            <DialogDescription>
              {t('sheet.approveText', { number: request.student?.admissionNumber ?? '' })}
            </DialogDescription>
          </DialogHeader>
          {open && <ApproveForm request={request} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ApproveForm({ request, onDone }: { request: ErasureRequest; onDone: () => void }) {
  const t = useTranslations('dataErasure');
  const errorCopy = useErrorCopy();
  const number = request.student?.admissionNumber ?? '';
  const [approve] = useMutation<
    ApproveDataErasureRequestMutation,
    ApproveDataErasureRequestMutationVariables
  >(APPROVE_DATA_ERASURE, REFETCH);
  const schema = z.object({
    admissionNumber: z
      .string()
      .refine((value) => number !== '' && value.trim() === number, t('sheet.mismatch')),
  });
  const form = useAppForm({
    defaultValues: { admissionNumber: '' },
    validators: { onSubmit: zodValidator(schema) },
    onSubmit: async () => {
      try {
        await approve({ variables: { id: request.id } });
        toast.success(t('sheet.approved'));
        onDone();
      } catch (err) {
        setFormSubmitError(form, { title: t('sheet.approveFailed'), description: errorCopy(err) });
      }
    },
  });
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
      <FieldGroup>
        <form.AppField name="admissionNumber">
          {(field) => (
            <field.TextField
              label={t('sheet.admissionNumber')}
              required
              autoComplete="off"
              testId={ids.approveInput}
              errorTestId={ids.approveError}
            />
          )}
        </form.AppField>
      </FieldGroup>
      <form.AppForm>
        <form.SubmitError />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" title={t('sheet.back')} onClick={onDone}>
            {t('sheet.back')}
          </Button>
          <form.SubmitButton testId={ids.approveConfirmBtn}>
            {t('sheet.approveConfirm')}
          </form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  );
}

function RejectButton({ id }: { id: string }) {
  const t = useTranslations('dataErasure');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        title={t('sheet.reject')}
        onClick={() => setOpen(true)}
        data-testid={ids.rejectBtn}
      >
        {t('sheet.reject')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent data-testid={ids.rejectDialog}>
          <DialogHeader>
            <DialogTitle>{t('sheet.rejectTitle')}</DialogTitle>
            <DialogDescription>
              {t('sheet.rejectHint', ERASURE_REJECTION_REASON_LENGTH)}
            </DialogDescription>
          </DialogHeader>
          {open && <RejectForm id={id} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function RejectForm({ id, onDone }: { id: string; onDone: () => void }) {
  const t = useTranslations('dataErasure');
  const errorCopy = useErrorCopy();
  const [reject] = useMutation<
    RejectDataErasureRequestMutation,
    RejectDataErasureRequestMutationVariables
  >(REJECT_DATA_ERASURE, REFETCH);
  const schema = z.object({
    reason: z.string().superRefine((value, ctx) => {
      const problem = grievanceTextProblem(
        normalizeGrievanceText(value),
        ERASURE_REJECTION_REASON_LENGTH,
      );
      if (problem) {
        ctx.addIssue({
          code: 'custom',
          message: t(`sheet.problems.${problem}`, ERASURE_REJECTION_REASON_LENGTH),
        });
      }
    }),
  });
  const form = useAppForm({
    defaultValues: { reason: '' },
    validators: { onSubmit: zodValidator(schema) },
    onSubmit: async ({ value }) => {
      try {
        await reject({
          variables: { id, input: { erasureRejectionText: normalizeGrievanceText(value.reason) } },
        });
        toast.success(t('sheet.rejected'));
        onDone();
      } catch (err) {
        setFormSubmitError(form, { title: t('sheet.rejectFailed'), description: errorCopy(err) });
      }
    },
  });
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
      <FieldGroup>
        <form.AppField name="reason">
          {(field) => (
            <field.TextareaField
              label={t('sheet.rejectReason')}
              description={t('sheet.rejectHint', ERASURE_REJECTION_REASON_LENGTH)}
              rows={4}
              required
              testId={ids.rejectReason}
              errorTestId={ids.rejectReasonError}
            />
          )}
        </form.AppField>
      </FieldGroup>
      <form.AppForm>
        <form.SubmitError />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" title={t('sheet.back')} onClick={onDone}>
            {t('sheet.back')}
          </Button>
          <form.SubmitButton testId={ids.rejectConfirmBtn}>
            {t('sheet.rejectConfirm')}
          </form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  );
}

function RetryButton({ request, enabled }: { request: ErasureRequest; enabled: boolean }) {
  const t = useTranslations('dataErasure');
  const errorCopy = useErrorCopy();
  const [retry, { loading }] = useMutation<
    RetryDataErasureRequestMutation,
    RetryDataErasureRequestMutationVariables
  >(RETRY_DATA_ERASURE, REFETCH);
  const label = request.status === 'FAILED' ? t('sheet.retry') : t('sheet.start');
  const onRetry = async () => {
    try {
      await retry({ variables: { id: request.id } });
      toast.success(t('sheet.retried'));
    } catch (err) {
      toast.error(t('sheet.retryFailed'), { description: errorCopy(err) });
    }
  };
  return (
    <Button
      variant="outline"
      title={enabled ? label : t('off.approveHint')}
      disabled={!enabled || loading}
      onClick={() => void onRetry()}
      data-testid={ids.retryBtn}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
      {label}
    </Button>
  );
}
