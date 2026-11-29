'use client';

import { useAuth } from '@roviq/auth';
import { GRIEVANCE_STATUS_VALUES, type GrievanceStatus } from '@roviq/common-types';
import { useQuery } from '@roviq/graphql';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DataTablePagination,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  ResponsiveDataTable,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import type { ColumnDef } from '@tanstack/react-table';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { parseAsStringLiteral, useQueryState } from 'nuqs';
import { useMemo, useState } from 'react';
import { ConcernStatus, useConcernFormat } from './concern-parts';
import { ConcernSheet } from './concern-sheet';
import { CONCERN_PAGE_SIZE, type Concern, GRIEVANCES } from './privacy-concern-queries';
import type {
  GrievancesQuery,
  GrievancesQueryVariables,
} from './privacy-concern-queries.generated';

const { institutePrivacy } = testIds;

const VIEWS = ['ALL', ...GRIEVANCE_STATUS_VALUES, 'OVERDUE'] as const;
type View = (typeof VIEWS)[number];

function filterOf(view: View): { status?: GrievanceStatus; overdue?: boolean } {
  if (view === 'ALL') return {};
  return view === 'OVERDUE' ? { overdue: true } : { status: view };
}

/** Every concern of the institute, for the staff who answer them. */
export function ConcernsRaisedCard() {
  const t = useTranslations('privacyConcerns');
  // The server refuses concerns in an impersonation session.
  const { isImpersonated } = useAuth();

  return (
    <Card data-testid={institutePrivacy.concerns}>
      <CardHeader>
        <CardTitle>{t('raised.title')}</CardTitle>
        <CardDescription>{t('raised.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isImpersonated ? (
          <p className="text-sm" data-testid={institutePrivacy.concernsImpersonated}>
            {t('mine.impersonated')}
          </p>
        ) : (
          <ConcernList />
        )}
      </CardContent>
    </Card>
  );
}

function ConcernList() {
  const t = useTranslations('privacyConcerns');
  const { day, person } = useConcernFormat();
  const [view, setView] = useQueryState('concerns', parseAsStringLiteral(VIEWS).withDefault('ALL'));
  const [openId, setOpenId] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const filter = useMemo(() => filterOf(view), [view]);
  const { data, loading, error, fetchMore, refetch } = useQuery<
    GrievancesQuery,
    GrievancesQueryVariables
  >(GRIEVANCES, {
    variables: { filter, first: CONCERN_PAGE_SIZE },
    fetchPolicy: 'cache-and-network',
  });
  const connection = data?.grievances;
  const concerns = connection?.edges.map(({ node }) => node) ?? [];

  const loadMore = async () => {
    setIsLoadingMore(true);
    try {
      await fetchMore({
        variables: { filter, first: CONCERN_PAGE_SIZE, after: connection?.pageInfo.endCursor },
      });
    } finally {
      setIsLoadingMore(false);
    }
  };

  const columns: ColumnDef<Concern, unknown>[] = [
    {
      id: 'number',
      header: t('raised.number'),
      cell: ({ row }) => (
        <Button
          variant="link"
          className="h-auto p-0"
          title={t('raised.open', { number: row.original.grievanceNumber })}
          onClick={() => setOpenId(row.original.id)}
          data-testid={institutePrivacy.concernOpenBtn(row.original.id)}
        >
          {row.original.grievanceNumber}
        </Button>
      ),
    },
    {
      id: 'category',
      header: t('raised.category'),
      cell: ({ row }) => t(`categories.${row.original.category}`),
    },
    {
      id: 'raisedBy',
      header: t('raised.raisedBy'),
      cell: ({ row }) => person(row.original.raisedBy),
    },
    {
      id: 'student',
      header: t('raised.student'),
      cell: ({ row }) => (row.original.student ? person(row.original.student) : '—'),
    },
    {
      id: 'status',
      header: t('raised.status'),
      cell: ({ row }) => (
        <ConcernStatus status={row.original.status} overdue={row.original.overdue} />
      ),
    },
    { id: 'due', header: t('raised.due'), cell: ({ row }) => day(row.original.dueAt) },
  ];

  return (
    <>
      <Select value={view} onValueChange={(value) => void setView(value as View)}>
        <SelectTrigger
          className="w-full sm:w-56"
          aria-label={t('raised.filter')}
          data-testid={institutePrivacy.concernFilter}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {VIEWS.map((value) => (
            <SelectItem key={value} value={value}>
              {value === 'ALL'
                ? t('raised.all')
                : value === 'OVERDUE'
                  ? t('overdue')
                  : t(`statuses.${value}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {error && !data ? (
        <Empty data-testid={institutePrivacy.concernsError}>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <AlertTriangle />
            </EmptyMedia>
            <EmptyTitle>{t('raised.loadError')}</EmptyTitle>
          </EmptyHeader>
          <Button variant="outline" title={t('retry')} onClick={() => void refetch()}>
            <RefreshCw className="me-2 size-4" aria-hidden="true" />
            {t('retry')}
          </Button>
        </Empty>
      ) : !loading && concerns.length === 0 ? (
        <Empty data-testid={institutePrivacy.concernsEmpty}>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Inbox />
            </EmptyMedia>
            <EmptyTitle>
              {view === 'ALL' ? t('raised.empty') : t('raised.emptyFiltered')}
            </EmptyTitle>
            {view === 'ALL' && <EmptyDescription>{t('raised.emptyHint')}</EmptyDescription>}
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <ResponsiveDataTable
            data-testid={institutePrivacy.concernsTable}
            columns={columns}
            data={concerns}
            getRowId={(concern) => concern.id}
            isLoading={loading && concerns.length === 0}
            skeletonRows={3}
            mobileCard={(concern) => (
              <Button
                variant="ghost"
                className="h-auto min-h-11 w-full flex-col items-start gap-1 whitespace-normal p-0 text-start"
                title={t('raised.open', { number: concern.grievanceNumber })}
                onClick={() => setOpenId(concern.id)}
                data-testid={institutePrivacy.concernCard(concern.id)}
              >
                <span className="font-medium">
                  {concern.grievanceNumber} · {t(`categories.${concern.category}`)}
                </span>
                <span className="text-sm text-muted-foreground">
                  {person(concern.raisedBy)}
                  {concern.student && ` · ${t('about', { name: person(concern.student) })}`}
                </span>
                <span className="text-sm text-muted-foreground">
                  {t('answerBy', { date: day(concern.dueAt) })}
                </span>
                <ConcernStatus status={concern.status} overdue={concern.overdue} />
              </Button>
            )}
          />
          <DataTablePagination
            hasNextPage={connection?.pageInfo.hasNextPage ?? false}
            isLoadingMore={isLoadingMore}
            onLoadMore={loadMore}
            totalCount={connection?.totalCount ?? 0}
            currentCount={concerns.length}
            labels={{
              loadMore: t('pagination.loadMore'),
              showing: t('pagination.showing'),
              of: t('pagination.of'),
            }}
          />
        </>
      )}
      <ConcernSheet id={openId} onClose={() => setOpenId(null)} />
    </>
  );
}
