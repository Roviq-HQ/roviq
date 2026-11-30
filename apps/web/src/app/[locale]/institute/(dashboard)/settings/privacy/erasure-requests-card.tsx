'use client';

import { useAuth } from '@roviq/auth';
import { DATA_ERASURE_STATUS_VALUES, type DataErasureStatus } from '@roviq/common-types';
import { useQuery } from '@roviq/graphql';
import {
  Button,
  Can,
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
import { FilePlus2, Inbox } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { parseAsString, parseAsStringLiteral, useQueryState } from 'nuqs';
import { useMemo, useState } from 'react';
import { ErasureNotice, ErasureStatus, LoadError, useErasureFormat } from './erasure-parts';
import {
  DATA_ERASURE_AVAILABILITY,
  DATA_ERASURE_REQUESTS,
  ERASURE_PAGE_SIZE,
  type ErasureRequest,
} from './erasure-queries';
import type {
  DataErasureAvailabilityQuery,
  DataErasureRequestsQuery,
  DataErasureRequestsQueryVariables,
} from './erasure-queries.generated';
import { ErasureSheet } from './erasure-sheet';
import { RecordErasureDialog } from './record-erasure-dialog';

const ids = testIds.instituteDataErasure;
const VIEWS = ['ALL', ...DATA_ERASURE_STATUS_VALUES, 'OVERDUE'] as const;
type View = (typeof VIEWS)[number];

function filterOf(view: View): { status?: DataErasureStatus; overdue?: boolean } {
  if (view === 'ALL') return {};
  return view === 'OVERDUE' ? { overdue: true } : { status: view };
}

/** Every erasure request of the institute, for the staff who record, decide and follow them. */
export function ErasureRequestsCard() {
  const t = useTranslations('dataErasure');
  const { day, person } = useErasureFormat();
  const { isImpersonated } = useAuth();
  const [view, setView] = useQueryState('erasure', parseAsStringLiteral(VIEWS).withDefault('ALL'));
  // In the URL, so the student page can link to a request.
  const [openId, setOpenId] = useQueryState('erasureRequest', parseAsString);
  const [recording, setRecording] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const filter = useMemo(() => filterOf(view), [view]);
  const { data: availability } = useQuery<DataErasureAvailabilityQuery>(DATA_ERASURE_AVAILABILITY);
  const { data, loading, error, fetchMore, refetch } = useQuery<
    DataErasureRequestsQuery,
    DataErasureRequestsQueryVariables
  >(DATA_ERASURE_REQUESTS, {
    variables: { filter, first: ERASURE_PAGE_SIZE },
    fetchPolicy: 'cache-and-network',
  });
  const connection = data?.dataErasureRequests;
  const requests = connection?.edges.map(({ node }) => node) ?? [];
  const enabled = availability?.dataErasureAvailability.executionEnabled;

  const loadMore = async () => {
    setIsLoadingMore(true);
    try {
      await fetchMore({
        variables: { filter, first: ERASURE_PAGE_SIZE, after: connection?.pageInfo.endCursor },
      });
    } finally {
      setIsLoadingMore(false);
    }
  };
  // Kept between renders: a new cell function would mount every cell again, under a click too.
  const columns = useMemo<ColumnDef<ErasureRequest, unknown>[]>(
    () => [
      {
        id: 'student',
        header: t('list.student'),
        cell: ({ row }) => (
          <OpenButton request={row.original} onOpen={(id) => void setOpenId(id)} />
        ),
      },
      {
        id: 'channel',
        header: t('list.channel'),
        cell: ({ row }) => t(`channels.${row.original.channel}`),
      },
      {
        id: 'status',
        header: t('list.status'),
        cell: ({ row }) => (
          <ErasureStatus status={row.original.status} overdue={row.original.overdue} />
        ),
      },
      {
        id: 'asked',
        header: t('list.asked'),
        cell: ({ row }) => <Day at={row.original.requestedAt} />,
      },
      { id: 'due', header: t('list.due'), cell: ({ row }) => <Day at={row.original.dueAt} /> },
    ],
    [t, setOpenId],
  );

  return (
    <Card data-testid={ids.list}>
      <CardHeader>
        <CardTitle>{t('list.title')}</CardTitle>
        <CardDescription>{t('list.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {enabled === false && (
          <ErasureNotice testId={ids.listOffNotice}>{t('off.staff')}</ErasureNotice>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Select value={view} onValueChange={(value) => void setView(value as View)}>
            <SelectTrigger
              className="w-full sm:w-56"
              aria-label={t('list.filter')}
              data-testid={ids.listFilter}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VIEWS.map((value) => (
                <SelectItem key={value} value={value}>
                  {value === 'ALL'
                    ? t('list.all')
                    : value === 'OVERDUE'
                      ? t('overdue')
                      : t(`statuses.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!isImpersonated && (
            <Can I="create" a="DataErasureRequest">
              <Button
                variant="outline"
                title={t('list.record')}
                onClick={() => setRecording(true)}
                data-testid={ids.recordBtn}
              >
                <FilePlus2 className="me-2 size-4" aria-hidden="true" />
                {t('list.record')}
              </Button>
            </Can>
          )}
        </div>

        {error && !data ? (
          <LoadError
            text={t('list.loadError')}
            testId={ids.listError}
            onRetry={() => void refetch()}
          />
        ) : !loading && requests.length === 0 ? (
          <Empty data-testid={ids.listEmpty}>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Inbox />
              </EmptyMedia>
              <EmptyTitle>{view === 'ALL' ? t('list.empty') : t('list.emptyFiltered')}</EmptyTitle>
              {view === 'ALL' && <EmptyDescription>{t('list.emptyHint')}</EmptyDescription>}
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <ResponsiveDataTable
              data-testid={ids.listTable}
              columns={columns}
              data={requests}
              getRowId={(request) => request.id}
              isLoading={loading && requests.length === 0}
              skeletonRows={3}
              mobileCard={(request) => (
                <Button
                  variant="ghost"
                  className="h-auto min-h-11 w-full flex-col items-start gap-1 whitespace-normal p-0 text-start"
                  title={t('list.open', { name: person(request.student) })}
                  onClick={() => void setOpenId(request.id)}
                  data-testid={ids.requestCard(request.id)}
                >
                  <span className="font-medium">
                    <StudentLabel request={request} />
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t('requestedOn', { date: day(request.requestedAt) })} ·{' '}
                    {t('answerBy', { date: day(request.dueAt) })}
                  </span>
                  <ErasureStatus status={request.status} overdue={request.overdue} />
                </Button>
              )}
            />
            <DataTablePagination
              hasNextPage={connection?.pageInfo.hasNextPage ?? false}
              isLoadingMore={isLoadingMore}
              onLoadMore={loadMore}
              totalCount={connection?.totalCount ?? 0}
              currentCount={requests.length}
              labels={{
                loadMore: t('list.pagination.loadMore'),
                showing: t('list.pagination.showing'),
                of: t('list.pagination.of'),
              }}
            />
          </>
        )}
      </CardContent>
      <ErasureSheet
        id={openId}
        executionEnabled={enabled ?? false}
        onClose={() => void setOpenId(null)}
      />
      <RecordErasureDialog open={recording} onClose={() => setRecording(false)} />
    </Card>
  );
}

function StudentLabel({ request }: { request: ErasureRequest }) {
  const { person } = useErasureFormat();
  const number = request.student?.admissionNumber;
  return number ? `${person(request.student)} · ${number}` : person(request.student);
}

function Day({ at }: { at: string }) {
  return useErasureFormat().day(at);
}

function OpenButton({
  request,
  onOpen,
}: {
  request: ErasureRequest;
  onOpen: (id: string) => void;
}) {
  const t = useTranslations('dataErasure');
  const { person } = useErasureFormat();
  return (
    <Button
      variant="link"
      className="h-auto whitespace-normal p-0 text-start"
      title={t('list.open', { name: person(request.student) })}
      onClick={() => onOpen(request.id)}
      data-testid={ids.openBtn(request.id)}
    >
      <StudentLabel request={request} />
    </Button>
  );
}
