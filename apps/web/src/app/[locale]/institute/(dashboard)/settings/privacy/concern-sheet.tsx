'use client';

import {
  GRIEVANCE_RESPONSE_MAX_LENGTH,
  grievanceTextProblem,
  normalizeGrievanceText,
} from '@roviq/common-types';
import { useMutation, useQuery } from '@roviq/graphql';
import { zodValidator } from '@roviq/i18n';
import {
  Button,
  Can,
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
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConcernStatus, ConcernText, useConcernFormat } from './concern-parts';
import {
  type Concern,
  GRIEVANCE,
  GRIEVANCES,
  MY_GRIEVANCES,
  RESOLVE_GRIEVANCE,
  START_GRIEVANCE,
} from './privacy-concern-queries';
import type {
  GrievanceQuery,
  GrievanceQueryVariables,
  ResolveGrievanceMutation,
  ResolveGrievanceMutationVariables,
  StartGrievanceMutation,
  StartGrievanceMutationVariables,
} from './privacy-concern-queries.generated';

const { institutePrivacy } = testIds;
const BOUNDS = { min: 1, max: GRIEVANCE_RESPONSE_MAX_LENGTH };
// The member who raised it may be the one who answers it.
const REFETCH = { refetchQueries: [GRIEVANCES, MY_GRIEVANCES], awaitRefetchQueries: true };

/** Reads the concern by itself, so it stays open when a step moves it out of the list's filter. */
export function ConcernSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useTranslations('privacyConcerns');
  const errorCopy = useErrorCopy();
  const { data, error, refetch } = useQuery<GrievanceQuery, GrievanceQueryVariables>(GRIEVANCE, {
    variables: { id: id ?? '' },
    skip: id === null,
    fetchPolicy: 'cache-and-network',
  });

  return (
    <Sheet open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        className="w-full overflow-y-auto sm:max-w-lg"
        data-testid={institutePrivacy.concernSheet}
      >
        {data ? (
          <ConcernDetail key={data.grievance.id} concern={data.grievance} />
        ) : (
          <>
            <SheetHeader>
              <SheetTitle>{t('raised.title')}</SheetTitle>
              <SheetDescription>{error ? errorCopy(error) : t('sheet.loading')}</SheetDescription>
            </SheetHeader>
            <div className="px-4">
              {error ? (
                <Button variant="outline" title={t('retry')} onClick={() => void refetch()}>
                  {t('retry')}
                </Button>
              ) : (
                <Skeleton className="h-40 w-full" />
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function ConcernDetail({ concern }: { concern: Concern }) {
  const t = useTranslations('privacyConcerns');
  const { day, person } = useConcernFormat();
  const errorCopy = useErrorCopy('privacyConcerns.errors');
  const [start, { loading: starting }] = useMutation<
    StartGrievanceMutation,
    StartGrievanceMutationVariables
  >(START_GRIEVANCE, REFETCH);

  const onStart = async () => {
    try {
      await start({ variables: { id: concern.id } });
      toast.success(t('sheet.started'));
    } catch (err) {
      toast.error(errorCopy(err));
    }
  };

  return (
    <>
      <SheetHeader>
        <SheetTitle>
          {concern.grievanceNumber} · {t(`categories.${concern.category}`)}
        </SheetTitle>
        <SheetDescription>
          {t('raisedOn', { date: day(concern.raisedAt) })} · {person(concern.raisedBy)}
          {concern.student && ` · ${t('about', { name: person(concern.student) })}`}
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-6 px-4 pb-24">
        <div className="flex flex-wrap items-center gap-2">
          <ConcernStatus status={concern.status} overdue={concern.overdue} />
          {concern.status !== 'RESOLVED' && (
            <span className="text-sm text-muted-foreground">
              {t('answerBy', { date: day(concern.dueAt) })}
            </span>
          )}
        </div>
        <ConcernText>{concern.description}</ConcernText>
        {concern.response && concern.resolvedAt ? (
          <div
            className="space-y-1 rounded-md bg-muted p-3"
            data-testid={institutePrivacy.concernAnswer}
          >
            <p className="text-xs font-semibold">
              {t('answerOn', { date: day(concern.resolvedAt) })} · {person(concern.resolvedBy)}
            </p>
            <ConcernText>{concern.response}</ConcernText>
          </div>
        ) : (
          <Can I="update" a="Grievance">
            {concern.status === 'OPEN' && (
              <Button
                variant="outline"
                title={t('sheet.start')}
                disabled={starting}
                onClick={() => void onStart()}
                data-testid={institutePrivacy.concernStartBtn}
              >
                {starting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                {t('sheet.start')}
              </Button>
            )}
            <AnswerForm id={concern.id} />
          </Can>
        )}
      </div>
    </>
  );
}

function AnswerForm({ id }: { id: string }) {
  const t = useTranslations('privacyConcerns');
  const errorCopy = useErrorCopy('privacyConcerns.errors');
  const [resolve] = useMutation<ResolveGrievanceMutation, ResolveGrievanceMutationVariables>(
    RESOLVE_GRIEVANCE,
    REFETCH,
  );
  const schema = z.object({
    response: z.string().superRefine((value, ctx) => {
      const problem = grievanceTextProblem(normalizeGrievanceText(value), BOUNDS);
      if (problem) {
        ctx.addIssue({ code: 'custom', message: t(`sheet.problems.${problem}`, BOUNDS) });
      }
    }),
  });
  const form = useAppForm({
    defaultValues: { response: '' },
    validators: { onSubmit: zodValidator(schema) },
    onSubmit: async ({ value }) => {
      try {
        await resolve({
          variables: { id, input: { grievanceAnswerText: normalizeGrievanceText(value.response) } },
        });
        toast.success(t('sheet.answered'));
      } catch (err) {
        setFormSubmitError(form, { title: t('sheet.failed'), description: errorCopy(err) });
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
        <form.AppField name="response">
          {(field) => (
            <field.TextareaField
              label={t('sheet.answer')}
              description={t('sheet.final', { max: GRIEVANCE_RESPONSE_MAX_LENGTH })}
              rows={6}
              required
              testId={institutePrivacy.concernResponse}
              errorTestId={institutePrivacy.concernResponseError}
            />
          )}
        </form.AppField>
      </FieldGroup>
      <form.AppForm>
        <form.SubmitError />
        <form.SubmitButton testId={institutePrivacy.concernResolveBtn}>
          {t('sheet.send')}
        </form.SubmitButton>
      </form.AppForm>
    </form>
  );
}
