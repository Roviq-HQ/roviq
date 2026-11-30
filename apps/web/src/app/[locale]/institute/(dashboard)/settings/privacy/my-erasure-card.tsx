'use client';

import { useAuth } from '@roviq/auth';
import {
  ERASURE_NOTE_MAX_LENGTH,
  grievanceTextProblem,
  normalizeGrievanceText,
} from '@roviq/common-types';
import { useMutation, useQuery } from '@roviq/graphql';
import { zodValidator } from '@roviq/i18n';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FieldGroup,
  Skeleton,
  setFormSubmitError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { usePersonName } from '@web/hooks/use-person-name';
import { Eraser, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  ErasurePreview,
  ErasureReport,
  ErasureStatus,
  ErasureText,
  LoadError,
  useErasureFormat,
  useErasurePreview,
} from './erasure-parts';
import {
  DATA_ERASURE_REQUESTS,
  ERASURE_PAGE_SIZE,
  type ErasureRequest,
  REQUEST_DATA_ERASURE,
  WITHDRAW_DATA_ERASURE,
} from './erasure-queries';
import type {
  DataErasureRequestsQuery,
  DataErasureRequestsQueryVariables,
  RequestDataErasureMutation,
  RequestDataErasureMutationVariables,
  WithdrawDataErasureRequestMutation,
  WithdrawDataErasureRequestMutationVariables,
} from './erasure-queries.generated';
import { CONCERN_MY_PROFILE, type ConcernChild } from './privacy-concern-queries';
import type { ConcernMyProfileQuery } from './privacy-concern-queries.generated';

const ids = testIds.instituteDataErasure;

/** A guardian asks to erase a linked child's data, and follows the requests about their children. */
export function MyErasureCard() {
  const t = useTranslations('dataErasure');
  // The server refuses a request in an impersonation session.
  const { isImpersonated } = useAuth();
  const [asking, setAsking] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const { data, loading, fetchMore, refetch } = useQuery<
    DataErasureRequestsQuery,
    DataErasureRequestsQueryVariables
  >(DATA_ERASURE_REQUESTS, {
    variables: { filter: {}, first: ERASURE_PAGE_SIZE },
    fetchPolicy: 'cache-and-network',
  });
  const connection = data?.dataErasureRequests;
  const requests = connection?.edges.map(({ node }) => node) ?? [];

  const loadMore = async () => {
    setIsLoadingMore(true);
    try {
      await fetchMore({
        variables: { filter: {}, first: ERASURE_PAGE_SIZE, after: connection?.pageInfo.endCursor },
      });
    } finally {
      setIsLoadingMore(false);
    }
  };

  return (
    <Card data-testid={ids.mine}>
      <CardHeader>
        <CardTitle>{t('mine.title')}</CardTitle>
        <CardDescription>{t('mine.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isImpersonated ? (
          <p className="text-sm" data-testid={ids.impersonated}>
            {t('impersonated')}
          </p>
        ) : asking ? (
          <AskForm onClose={() => setAsking(false)} />
        ) : (
          <Button
            variant="outline"
            title={t('mine.ask')}
            onClick={() => setAsking(true)}
            data-testid={ids.askBtn}
          >
            <Eraser className="me-2 size-4" aria-hidden="true" />
            {t('mine.ask')}
          </Button>
        )}
        {!data && loading ? (
          <Skeleton className="h-16 w-full" />
        ) : !data ? (
          <LoadError
            text={t('mine.loadError')}
            testId={ids.mineError}
            onRetry={() => void refetch()}
          />
        ) : requests.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid={ids.mineEmpty}>
            {t('mine.empty')}
          </p>
        ) : (
          <>
            <ul className="space-y-3">
              {requests.map((request) => (
                <MyRequest key={request.id} request={request} />
              ))}
            </ul>
            {connection?.pageInfo.hasNextPage && (
              <Button
                variant="outline"
                title={t('list.pagination.loadMore')}
                disabled={isLoadingMore}
                onClick={() => void loadMore()}
                data-testid={ids.mineMoreBtn}
              >
                {isLoadingMore && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                {t('list.pagination.loadMore')}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

interface AskValues {
  studentProfileId: string;
  note: string;
}

function AskForm({ onClose }: { onClose: () => void }) {
  const t = useTranslations('dataErasure');
  const { day } = useErasureFormat();
  const errorCopy = useErrorCopy();
  const personName = usePersonName();
  const [confirming, setConfirming] = useState<AskValues | null>(null);
  const { data: profile } = useQuery<ConcernMyProfileQuery>(CONCERN_MY_PROFILE);
  const children: readonly ConcernChild[] =
    (profile?.myProfile && 'children' in profile.myProfile && profile.myProfile.children) || [];
  const [ask, { loading: sending }] = useMutation<
    RequestDataErasureMutation,
    RequestDataErasureMutationVariables
  >(REQUEST_DATA_ERASURE, { refetchQueries: [DATA_ERASURE_REQUESTS] });

  const schema = z.object({
    studentProfileId: z.string().min(1, t('form.problems.child')),
    note: z.string().superRefine((value, ctx) => {
      const text = normalizeGrievanceText(value);
      const bounds = { min: 0, max: ERASURE_NOTE_MAX_LENGTH };
      const problem = grievanceTextProblem(text, bounds);
      if (problem) ctx.addIssue({ code: 'custom', message: t(`form.problems.${problem}`, bounds) });
    }),
  });
  const form = useAppForm({
    defaultValues: { studentProfileId: '', note: '' } satisfies AskValues as AskValues,
    validators: { onSubmit: zodValidator(schema) },
    onSubmit: ({ value }) => setConfirming(value),
  });

  const send = async (values: AskValues) => {
    try {
      const { data } = await ask({
        variables: {
          input: {
            studentProfileId: values.studentProfileId,
            erasureRequestNote: normalizeGrievanceText(values.note) || null,
          },
        },
      });
      toast.success(
        data ? t('mine.recorded', { date: day(data.requestDataErasure.dueAt) }) : t('mine.title'),
      );
      onClose();
    } catch (err) {
      setConfirming(null);
      setFormSubmitError(form, { title: t('form.failed'), description: errorCopy(err) });
    }
  };

  if (profile && children.length === 0) {
    return (
      <div className="space-y-2">
        <p className="text-sm">{t('mine.noChildren')}</p>
        <Button
          type="button"
          variant="outline"
          title={t('cancel')}
          onClick={onClose}
          data-testid={ids.noChildrenCancelBtn}
        >
          {t('cancel')}
        </Button>
      </div>
    );
  }
  return (
    <>
      <form
        noValidate
        className="max-w-2xl space-y-6 rounded-md border p-4"
        data-testid={ids.form}
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void form.handleSubmit();
        }}
      >
        <FieldGroup>
          <form.AppField name="studentProfileId">
            {(field) => (
              <field.SelectField
                label={t('form.child')}
                placeholder={t('form.childPlaceholder')}
                options={children.map((child) => ({
                  value: child.studentProfileId,
                  label: personName(child.firstName, child.lastName) || t('unknownPerson'),
                }))}
                optional={false}
                testId={ids.childSelect}
              />
            )}
          </form.AppField>
          <form.AppField name="note">
            {(field) => (
              <field.TextareaField
                label={t('form.note')}
                description={t('form.noteLimit', { max: ERASURE_NOTE_MAX_LENGTH })}
                rows={4}
                testId={ids.noteInput}
                errorTestId={ids.noteError}
              />
            )}
          </form.AppField>
        </FieldGroup>
        <form.Subscribe selector={(state) => state.values.studentProfileId}>
          {(studentProfileId) =>
            studentProfileId && (
              <div className="space-y-2">
                <p className="text-sm font-semibold">{t('preview.title')}</p>
                <ChildPreview studentProfileId={studentProfileId} />
              </div>
            )
          }
        </form.Subscribe>
        <form.AppForm>
          <form.SubmitError />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" title={t('cancel')} onClick={onClose}>
              {t('cancel')}
            </Button>
            <form.SubmitButton testId={ids.sendBtn}>{t('form.send')}</form.SubmitButton>
          </div>
        </form.AppForm>
      </form>
      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && !sending && setConfirming(null)}
      >
        <AlertDialogContent data-testid={ids.confirmDialog}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('form.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('form.confirmText')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={sending}>{t('form.back')}</AlertDialogCancel>
            <Button
              variant="destructive"
              title={t('form.confirm')}
              disabled={sending}
              onClick={() => {
                if (confirming) void send(confirming);
              }}
              data-testid={ids.confirmBtn}
            >
              {sending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {t('form.confirm')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ChildPreview({ studentProfileId }: { studentProfileId: string }) {
  return <ErasurePreview state={useErasurePreview(studentProfileId)} staff={false} />;
}

function MyRequest({ request }: { request: ErasureRequest }) {
  const t = useTranslations('dataErasure');
  const { day, person } = useErasureFormat();
  const { isImpersonated } = useAuth();
  const open = !['COMPLETED', 'REJECTED', 'WITHDRAWN'].includes(request.status);
  return (
    <li className="space-y-2 rounded-md border p-4" data-testid={ids.mineItem(request.id)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{person(request.student)}</span>
        <ErasureStatus status={request.status} overdue={request.overdue} />
      </div>
      <p className="text-xs text-muted-foreground">
        {t('requestedOn', { date: day(request.requestedAt) })}
        {open && ` · ${t('answerBy', { date: day(request.dueAt) })}`}
        {request.completedAt && ` · ${t('completedOn', { date: day(request.completedAt) })}`}
      </p>
      {request.note && <ErasureText>{request.note}</ErasureText>}
      {request.rejectionReason && (
        <div className="space-y-1 rounded-md bg-muted p-3">
          <p className="text-xs font-semibold">{t('mine.rejectedBecause')}</p>
          <ErasureText>{request.rejectionReason}</ErasureText>
        </div>
      )}
      {request.status === 'COMPLETED' && request.report && (
        <ErasureReport report={request.report} />
      )}
      {request.canWithdraw && !isImpersonated && (
        <WithdrawButton request={request} name={person(request.student)} />
      )}
    </li>
  );
}

export function WithdrawButton({ request, name }: { request: ErasureRequest; name: string }) {
  const t = useTranslations('dataErasure');
  const errorCopy = useErrorCopy();
  const [confirming, setConfirming] = useState(false);
  const [withdraw, { loading }] = useMutation<
    WithdrawDataErasureRequestMutation,
    WithdrawDataErasureRequestMutationVariables
  >(WITHDRAW_DATA_ERASURE, { refetchQueries: [DATA_ERASURE_REQUESTS] });

  const onWithdraw = async () => {
    try {
      await withdraw({ variables: { id: request.id } });
      toast.success(t('mine.withdrawn'));
    } catch (err) {
      toast.error(errorCopy(err));
    } finally {
      setConfirming(false);
    }
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        title={t('mine.withdrawLabel', { name })}
        aria-label={t('mine.withdrawLabel', { name })}
        onClick={() => setConfirming(true)}
        data-testid={ids.withdrawBtn(request.id)}
      >
        {t('mine.withdraw')}
      </Button>
      <AlertDialog open={confirming} onOpenChange={(open) => !loading && setConfirming(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('mine.withdrawTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('mine.withdrawText')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loading}>{t('form.back')}</AlertDialogCancel>
            <Button
              title={t('mine.withdraw')}
              disabled={loading}
              onClick={() => void onWithdraw()}
              data-testid={ids.withdrawConfirmBtn}
            >
              {loading && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {t('mine.withdraw')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
