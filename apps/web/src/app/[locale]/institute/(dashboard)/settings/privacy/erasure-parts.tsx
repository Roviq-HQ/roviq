'use client';

import {
  type DataErasureStatus,
  ERASURE_KEPT_KEYS,
  type ErasureRowKey,
  type ErasureStudentState,
} from '@roviq/common-types';
import { useQuery } from '@roviq/graphql';
import { useFormatDate } from '@roviq/i18n';
import { Badge, Button, Skeleton, useAbility } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { usePersonName } from '@web/hooks/use-person-name';
import { parseISO } from 'date-fns';
import {
  AlertTriangle,
  Ban,
  CheckCheck,
  CircleDot,
  Clock,
  Info,
  RefreshCw,
  ThumbsUp,
  Undo2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  DATA_ERASURE_PREVIEW,
  type ErasurePreviewData,
  type ErasureRequest,
} from './erasure-queries';
import type {
  DataErasurePreviewQuery,
  DataErasurePreviewQueryVariables,
} from './erasure-queries.generated';

const ids = testIds.instituteDataErasure;

const ICON: Record<DataErasureStatus, typeof Clock> = {
  PENDING: CircleDot,
  APPROVED: ThumbsUp,
  IN_PROGRESS: Clock,
  COMPLETED: CheckCheck,
  FAILED: AlertTriangle,
  REJECTED: Ban,
  WITHDRAWN: Undo2,
};

/** Staff hold the pair for every request of the institute; a guardian's rule is for their children. */
export function useErasureRole(): 'staff' | 'guardian' | 'none' {
  const rules = useAbility()
    .rulesFor('read', 'DataErasureRequest')
    .filter((rule) => !rule.inverted);
  if (rules.some((rule) => !rule.conditions)) return 'staff';
  return rules.length > 0 ? 'guardian' : 'none';
}

export function ErasureStatus({ status, overdue }: Pick<ErasureRequest, 'status' | 'overdue'>) {
  const t = useTranslations('dataErasure');
  const Icon = ICON[status];
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge
        variant={
          status === 'FAILED' ? 'destructive' : status === 'COMPLETED' ? 'secondary' : 'outline'
        }
      >
        <Icon aria-hidden="true" />
        {t(`statuses.${status}`)}
      </Badge>
      {overdue && (
        <Badge variant="destructive" data-testid={ids.overdueBadge}>
          <AlertTriangle aria-hidden="true" />
          {t('overdue')}
        </Badge>
      )}
    </span>
  );
}

export function useErasureFormat() {
  const t = useTranslations('dataErasure');
  const { format } = useFormatDate();
  const personName = usePersonName();
  return {
    day: (at: string) => format(parseISO(at), 'dd/MM/yyyy'),
    person: (person: ErasureRequest['student']) =>
      (person && personName(person.firstName, person.lastName)) || t('unknownPerson'),
  };
}

/** Text a person typed: always a text node, with its line breaks. */
export function ErasureText({ children }: { children: string }) {
  return <p className="whitespace-pre-wrap break-words text-sm">{children}</p>;
}

export function ErasureNotice({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-md border bg-muted p-3 text-sm"
      data-testid={testId}
    >
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

export function LoadError({
  text,
  testId,
  onRetry,
}: {
  text: string;
  testId: string;
  onRetry: () => void;
}) {
  const t = useTranslations('dataErasure');
  return (
    <div className="space-y-2" data-testid={testId}>
      <p className="text-sm">{text}</p>
      <Button variant="outline" size="sm" title={t('retry')} onClick={onRetry}>
        <RefreshCw className="me-2 size-4" aria-hidden="true" />
        {t('retry')}
      </Button>
    </div>
  );
}

export interface ErasurePreviewState {
  preview: ErasurePreviewData | undefined;
  loading: boolean;
  refetch: () => void;
}

/** What an approval would erase for the student now; always asked again, never only cached. */
export function useErasurePreview(studentProfileId: string, skip = false): ErasurePreviewState {
  const { data, loading, refetch } = useQuery<
    DataErasurePreviewQuery,
    DataErasurePreviewQueryVariables
  >(DATA_ERASURE_PREVIEW, {
    variables: { studentProfileId },
    skip,
    fetchPolicy: 'cache-and-network',
  });
  return {
    preview: data?.dataErasurePreview,
    loading,
    // A failed reload leaves what is shown; the server checks it again at approval.
    refetch: () => void refetch().catch(() => undefined),
  };
}

/** The ticked rows, with what would go and what would stay. */
export function ErasureNow({ preview }: { preview: ErasurePreviewData }) {
  const t = useTranslations('dataErasure');
  const itemText = useItemText();
  const now = preview.items.filter((item) => item.ticked);
  if (now.length === 0) return <p className="text-sm">{t('preview.nothing')}</p>;
  return (
    <ul className="list-disc space-y-1 ps-5 text-sm">
      {now.map((item) => (
        <li key={item.key} data-testid={ids.previewRow(item.key)}>
          {[
            t(`rows.${item.key}`),
            itemText(
              item,
              (count) => t('preview.count', { count }),
              t('preview.count', { count: 0 }),
              '',
            ),
          ]
            .filter(Boolean)
            .join(': ')}
        </li>
      ))}
    </ul>
  );
}

export function ErasurePreview({
  state: { preview, loading, refetch },
  staff,
}: {
  state: ErasurePreviewState;
  staff: boolean;
}) {
  const t = useTranslations('dataErasure');
  if (!preview && loading) return <Skeleton className="h-32 w-full" aria-busy="true" />;
  if (!preview) {
    return <LoadError text={t('preview.loadError')} testId={ids.previewError} onRetry={refetch} />;
  }
  if (!preview.policySet) {
    return (
      <p className="text-sm" data-testid={ids.preview}>
        {t(staff ? 'preview.notSetStaff' : 'preview.notSet')}
      </p>
    );
  }
  const later = preview.items.filter((item) => !item.ticked);
  // Only whoever decides gets numbers, and with them what stays and why.
  const counted = preview.items.every((item) => !item.ticked || item.erased != null);
  return (
    <div className="space-y-4" data-testid={ids.preview}>
      <div className="space-y-2">
        <p className="text-sm font-medium">{t(counted ? 'preview.now' : 'preview.covered')}</p>
        {!counted && (
          <p className="text-sm text-muted-foreground" data-testid={ids.previewMayStay}>
            {t('preview.mayStay')}
          </p>
        )}
        <ErasureNow preview={preview} />
      </div>
      {later.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">{t('preview.later')}</p>
          <p className="text-sm text-muted-foreground">
            {t('preview.laterHint', { state: t(`state.${preview.studentState}`) })}
          </p>
          <ul className="list-disc space-y-1 ps-5 text-sm">
            {later.map((item) => (
              <li key={item.key} data-testid={ids.previewRow(item.key)}>
                {t(`rows.${item.key}`)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <AlwaysKept />
    </div>
  );
}

type ErasureItem = NonNullable<ErasureRequest['report']>['items'][number];

/** One row of a preview or a result: what goes, what stays and why. */
function useItemText() {
  const t = useTranslations('dataErasure');
  return (
    item: Pick<ErasureItem, 'erased' | 'kept' | 'reason'>,
    gone: (count: number) => string,
    none: string,
    uncounted: string,
  ) => {
    const { erased, kept, reason } = item;
    if (erased == null || kept == null) return uncounted;
    return [
      erased > 0 && gone(erased),
      kept > 0 && t('report.kept', { count: kept }),
      kept > 0 && reason && t(`report.reasons.${reason}`),
      erased === 0 && kept === 0 && none,
    ]
      .filter(Boolean)
      .join(' · ');
  };
}

/** The same list in the settings, the preview and the result. */
export function AlwaysKept({ testId }: { testId?: string }) {
  const t = useTranslations('dataErasure');
  return (
    <div className="space-y-2" data-testid={testId}>
      <p className="text-sm font-medium">{t('kept.title')}</p>
      <p className="text-sm text-muted-foreground">{t('kept.description')}</p>
      <ul className="list-disc space-y-1 ps-5 text-sm">
        {ERASURE_KEPT_KEYS.map((key) => (
          <li key={key}>
            {t(`kept.rows.${key}.name`)}
            <span className="text-muted-foreground"> · {t(`kept.rows.${key}.reason`)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The result; of a run that stopped, what it has done so far. */
export function ErasureReport({
  report,
  partial = false,
}: {
  report: NonNullable<ErasureRequest['report']>;
  partial?: boolean;
}) {
  const t = useTranslations('dataErasure');
  const itemText = useItemText();
  return (
    <div className="space-y-4" data-testid={ids.report}>
      <div className="space-y-2">
        <p className="text-sm font-medium">{t(partial ? 'report.partialTitle' : 'report.title')}</p>
        <ul className="list-disc space-y-1 ps-5 text-sm">
          {report.items.map((item) => (
            <li key={item.key} data-testid={ids.reportRow(item.key)}>
              {t(`rows.${item.key}`)}:{' '}
              {item.reason === 'SETUP'
                ? t('report.reasons.SETUP')
                : itemText(
                    item,
                    (count) => t('report.erased', { count }),
                    t('report.nothing'),
                    t(partial ? 'report.uncountedSoFar' : 'report.uncounted'),
                  )}
            </li>
          ))}
        </ul>
        {report.filesRemoved != null && (
          <p className="text-sm" data-testid={ids.reportFiles}>
            {t(partial ? 'report.filesSoFar' : 'report.files', { count: report.filesRemoved })}
          </p>
        )}
        {report.filesKept != null && report.filesKept > 0 && (
          <p className="text-sm" data-testid={ids.reportFilesKept}>
            {t('report.filesKept', { count: report.filesKept })}
          </p>
        )}
      </div>
      {!partial && <AlwaysKept />}
    </div>
  );
}

export function FixedItems({
  items,
  state,
  version,
}: {
  items: readonly ErasureRowKey[];
  state: ErasureStudentState;
  version: number;
}) {
  const t = useTranslations('dataErasure');
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t('sheet.items')}</p>
      <p className="text-sm text-muted-foreground">
        {t('sheet.fixed', { state: t(`state.${state}`), version })}
      </p>
      <ul className="list-disc space-y-1 ps-5 text-sm">
        {items.map((key) => (
          <li key={key}>{t(`rows.${key}`)}</li>
        ))}
      </ul>
    </div>
  );
}
