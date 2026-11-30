'use client';

import { useAuth } from '@roviq/auth';
import {
  CLOSED_ENQUIRY_RETENTION_MONTHS,
  ErrorCode,
  NON_ADMITTED_APPLICATION_RETENTION_DAYS,
} from '@roviq/common-types';
import { extractGraphQLErrorCode, useLazyQuery, useMutation, useQuery } from '@roviq/graphql';
import { zodValidator } from '@roviq/i18n';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldGroup,
  Skeleton,
  setFormSubmitError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { dataRetentionHelp } from '@web/help/institute-settings/data-retention.help';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { Loader2, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  DATA_RETENTION,
  DATA_RETENTION_PREVIEW,
  UPDATE_DATA_RETENTION,
} from './data-retention-queries';
import type {
  DataRetentionPreviewQuery,
  DataRetentionPreviewQueryVariables,
  DataRetentionQuery,
  UpdateDataRetentionMutation,
  UpdateDataRetentionMutationVariables,
} from './data-retention-queries.generated';

const { institutePrivacy } = testIds;

type Retention = DataRetentionQuery['dataRetention'];
interface Periods {
  closedEnquiryMonths: number | null;
  nonAdmittedApplicationDays: number | null;
}

/** How long the institute keeps what did not lead to an admission; off until an admin sets it. */
export function DataRetentionCard() {
  const t = useTranslations('dataRetention');
  // The server refuses a change in an impersonation session.
  const { isImpersonated } = useAuth();
  const [editing, setEditing] = useState(false);
  const { data, loading, refetch } = useQuery<DataRetentionQuery>(DATA_RETENTION, {
    fetchPolicy: 'cache-and-network',
  });
  const retention = data?.dataRetention;

  return (
    <Card data-testid={institutePrivacy.retention}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!retention && loading ? (
          <Skeleton className="h-16 w-full max-w-md" />
        ) : !retention ? (
          <div className="space-y-2" data-testid={institutePrivacy.retentionError}>
            <p className="text-sm">{t('loadError')}</p>
            <Button variant="outline" size="sm" title={t('retry')} onClick={() => void refetch()}>
              <RefreshCw className="me-2 size-4" aria-hidden="true" />
              {t('retry')}
            </Button>
          </div>
        ) : editing ? (
          <RetentionForm retention={retention} onClose={() => setEditing(false)} />
        ) : (
          <>
            <dl className="space-y-2 text-sm">
              <div data-testid={institutePrivacy.retentionEnquiries}>
                <dt className="font-medium">{t('enquiries')}</dt>
                <dd>
                  {retention.closedEnquiryMonths == null
                    ? t('kept')
                    : t('afterMonths', { count: retention.closedEnquiryMonths })}
                </dd>
              </div>
              <div data-testid={institutePrivacy.retentionApplications}>
                <dt className="font-medium">{t('applications')}</dt>
                <dd>
                  {retention.nonAdmittedApplicationDays == null
                    ? t('kept')
                    : t('afterDays', { count: retention.nonAdmittedApplicationDays })}
                </dd>
              </div>
            </dl>
            <WhatHappens />
            <p className="text-sm" data-testid={institutePrivacy.retentionErased}>
              {t('erasedSoFar', {
                enquiries: retention.erasedEnquiries,
                applications: retention.erasedApplications,
              })}
            </p>
            {isImpersonated ? (
              <p className="text-sm" data-testid={institutePrivacy.retentionImpersonated}>
                {t('impersonated')}
              </p>
            ) : (
              <Button
                variant="outline"
                title={t('change')}
                onClick={() => setEditing(true)}
                data-testid={institutePrivacy.retentionEditBtn}
              >
                {t('change')}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function WhatHappens() {
  const t = useTranslations('dataRetention');
  return (
    <ul className="list-disc space-y-1 ps-5 text-sm text-muted-foreground">
      <li>{t('job.when')}</li>
      <li>{t('job.enquiries')}</li>
      <li>{t('job.applications')}</li>
      <li>{t('job.never')}</li>
      <li>{t('job.final')}</li>
      <li>{t('job.audit')}</li>
    </ul>
  );
}

function RetentionForm({ retention, onClose }: { retention: Retention; onClose: () => void }) {
  const t = useTranslations('dataRetention');
  const errorCopy = useErrorCopy();
  const [review, setReview] = useState<{
    periods: Periods;
    due: DataRetentionPreviewQuery['dataRetentionPreview'];
  } | null>(null);
  const [loadPreview] = useLazyQuery<DataRetentionPreviewQuery, DataRetentionPreviewQueryVariables>(
    DATA_RETENTION_PREVIEW,
    { fetchPolicy: 'network-only' },
  );
  const [save, { loading: saving }] = useMutation<
    UpdateDataRetentionMutation,
    UpdateDataRetentionMutationVariables
  >(UPDATE_DATA_RETENTION, {
    update: (cache, { data }) => {
      if (!data) return;
      cache.writeQuery<DataRetentionQuery>({
        query: DATA_RETENTION,
        data: { dataRetention: data.updateDataRetention },
      });
    },
  });
  // The periods this form was opened with: the server refuses the save when others are stored now.
  const [opened] = useState<Periods>({
    closedEnquiryMonths: retention.closedEnquiryMonths ?? null,
    nonAdmittedApplicationDays: retention.nonAdmittedApplicationDays ?? null,
  });

  const period = (bounds: { min: number; max: number }) => {
    const message = t('outOfBounds', bounds);
    return z
      .number()
      .refine((n) => Number.isInteger(n) && n >= bounds.min && n <= bounds.max, message)
      .optional();
  };
  const schema = z.object({
    closedEnquiryMonths: period(CLOSED_ENQUIRY_RETENTION_MONTHS),
    nonAdmittedApplicationDays: period(NON_ADMITTED_APPLICATION_RETENTION_DAYS),
  });

  const failed = (err: unknown) => {
    const code = extractGraphQLErrorCode(err);
    setFormSubmitError(form, {
      title: t('saveFailed'),
      description:
        code === ErrorCode.DATA_RETENTION_INVALID
          ? t('invalid')
          : code === ErrorCode.CONCURRENT_MODIFICATION
            ? t('changedMeanwhile')
            : errorCopy(err),
    });
  };

  const store = async (periods: Periods) => {
    try {
      await save({ variables: { input: periods, current: opened } });
      toast.success(t('saved'));
      onClose();
    } catch (err) {
      setReview(null);
      failed(err);
    }
  };

  const form = useAppForm({
    defaultValues: {
      closedEnquiryMonths: retention.closedEnquiryMonths ?? undefined,
      nonAdmittedApplicationDays: retention.nonAdmittedApplicationDays ?? undefined,
    } as { closedEnquiryMonths?: number; nonAdmittedApplicationDays?: number },
    validators: { onSubmit: zodValidator(schema) },
    onSubmit: async ({ value }) => {
      const periods: Periods = {
        closedEnquiryMonths: value.closedEnquiryMonths ?? null,
        nonAdmittedApplicationDays: value.nonAdmittedApplicationDays ?? null,
      };
      // Switching everything off erases nothing, so it needs no second look.
      if (periods.closedEnquiryMonths === null && periods.nonAdmittedApplicationDays === null) {
        await store(periods);
        return;
      }
      try {
        const { data, error } = await loadPreview({ variables: { input: periods } });
        if (!data) throw error;
        setReview({ periods, due: data.dataRetentionPreview });
      } catch (err) {
        failed(err);
      }
    },
  });

  return (
    <>
      <form
        noValidate
        className="max-w-lg space-y-6"
        data-testid={institutePrivacy.retentionForm}
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void form.handleSubmit();
        }}
      >
        <FieldGroup>
          <form.AppField name="closedEnquiryMonths">
            {(field) => (
              <field.NumberField
                label={t('form.enquiryMonths')}
                help={dataRetentionHelp.closedEnquiryMonths}
                description={t('form.limit', CLOSED_ENQUIRY_RETENTION_MONTHS)}
                min={CLOSED_ENQUIRY_RETENTION_MONTHS.min}
                max={CLOSED_ENQUIRY_RETENTION_MONTHS.max}
                testId={institutePrivacy.retentionMonthsInput}
              />
            )}
          </form.AppField>
          <form.AppField name="nonAdmittedApplicationDays">
            {(field) => (
              <field.NumberField
                label={t('form.applicationDays')}
                help={dataRetentionHelp.nonAdmittedApplicationDays}
                description={t('form.limit', NON_ADMITTED_APPLICATION_RETENTION_DAYS)}
                min={NON_ADMITTED_APPLICATION_RETENTION_DAYS.min}
                max={NON_ADMITTED_APPLICATION_RETENTION_DAYS.max}
                testId={institutePrivacy.retentionDaysInput}
              />
            )}
          </form.AppField>
        </FieldGroup>
        <WhatHappens />
        <form.AppForm>
          <form.SubmitError />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              title={t('cancel')}
              onClick={onClose}
              data-testid={institutePrivacy.retentionCancelBtn}
            >
              {t('cancel')}
            </Button>
            <form.SubmitButton testId={institutePrivacy.retentionSaveBtn}>
              {t('save')}
            </form.SubmitButton>
          </div>
        </form.AppForm>
      </form>

      <Dialog open={review !== null} onOpenChange={(open) => !open && !saving && setReview(null)}>
        <DialogContent data-testid={institutePrivacy.retentionReview}>
          <DialogHeader>
            <DialogTitle>{t('review.title')}</DialogTitle>
            <DialogDescription>
              {t('review.due', {
                enquiries: review?.due.enquiries ?? 0,
                applications: review?.due.applications ?? 0,
              })}
            </DialogDescription>
          </DialogHeader>
          <ul
            className="list-disc space-y-1 ps-5 text-sm"
            data-testid={institutePrivacy.retentionReviewPeriods}
          >
            <li>
              {t('enquiries')}:{' '}
              {review?.periods.closedEnquiryMonths == null
                ? t('kept')
                : t('afterMonths', { count: review.periods.closedEnquiryMonths })}
            </li>
            <li>
              {t('applications')}:{' '}
              {review?.periods.nonAdmittedApplicationDays == null
                ? t('kept')
                : t('afterDays', { count: review.periods.nonAdmittedApplicationDays })}
            </li>
          </ul>
          <p className="text-sm">{t('review.final')}</p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              title={t('review.back')}
              disabled={saving}
              onClick={() => setReview(null)}
              data-testid={institutePrivacy.retentionReviewBackBtn}
            >
              {t('review.back')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              title={t('review.confirm')}
              disabled={saving}
              onClick={() => {
                if (review) void store(review.periods);
              }}
              data-testid={institutePrivacy.retentionConfirmBtn}
            >
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {t('review.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
