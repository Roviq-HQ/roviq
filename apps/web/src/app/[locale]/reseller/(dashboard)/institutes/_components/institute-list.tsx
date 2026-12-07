'use client';

import type { ResellerInstituteFilterInput } from '@roviq/graphql/generated';
import { useFormatDate, useI18nField } from '@roviq/i18n';
import {
  Button,
  DataCard,
  DataTablePagination,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  ResponsiveDataTable,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import type { ColumnDef } from '@tanstack/react-table';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { CircleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { type ResellerInstituteNode, useResellerInstitutes } from '../use-reseller-institutes';
import { InstituteStatusBadge, InstituteTypeBadge } from './institute-badges';
import { useLiveRefresh } from './live-institutes';

const { resellerInstitutes } = testIds;
const DASH = '\u2014';

interface InstituteListProps {
  filter: ResellerInstituteFilterInput;
  emptyState: React.ReactNode;
  /** Off where every row is of the same group. */
  withGroup?: boolean;
  /** Receives the loaded rows whenever they change, for a page-level export. */
  onRowsChange?: (rows: ResellerInstituteNode[]) => void;
  'data-testid'?: string;
}

/** The institutes matching a filter, page by page: a table, cards on a phone. */
export function InstituteList({
  filter,
  emptyState,
  withGroup = true,
  onRowsChange,
  'data-testid': testId = resellerInstitutes.table,
}: InstituteListProps) {
  const t = useTranslations('resellerInstitutes');
  const errorCopy = useErrorCopy();
  const resolveI18n = useI18nField();
  const router = useRouter();
  const columns = useInstituteColumns(withGroup);
  const [isLoadingMore, setIsLoadingMore] = React.useState(false);
  const { institutes, totalCount, hasNextPage, loading, error, loadMore, refetch, refresh } =
    useResellerInstitutes(filter);
  useLiveRefresh(refresh);

  React.useEffect(() => {
    onRowsChange?.(institutes);
  }, [institutes, onRowsChange]);

  const handleLoadMore = async () => {
    setIsLoadingMore(true);
    try {
      await loadMore();
    } finally {
      setIsLoadingMore(false);
    }
  };

  if (error && institutes.length === 0 && !loading) {
    return (
      <Empty className="py-12" role="alert" data-testid={resellerInstitutes.loadError}>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CircleAlert />
          </EmptyMedia>
          <EmptyTitle>{t('loadFailed')}</EmptyTitle>
          <EmptyDescription>{errorCopy(error)}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button
            variant="outline"
            title={t('retry')}
            onClick={() => void refetch()}
            data-testid={resellerInstitutes.retryBtn}
          >
            {t('retry')}
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <div className="space-y-4">
      <ResponsiveDataTable
        data-testid={testId}
        columns={columns}
        data={institutes}
        isLoading={loading && institutes.length === 0}
        onRowClick={(row) => router.push(`/institutes/${row.id}`)}
        mobileCard={(institute) => (
          <DataCard
            title={resolveI18n(institute.name)}
            subtitle={institute.code}
            href={`/institutes/${institute.id}`}
            badge={<InstituteStatusBadge status={institute.status} />}
            data-testid={resellerInstitutes.card(institute.id)}
          />
        )}
        emptyState={emptyState}
      />
      {institutes.length > 0 && (
        <DataTablePagination
          hasNextPage={hasNextPage}
          isLoadingMore={isLoadingMore}
          onLoadMore={handleLoadMore}
          totalCount={totalCount}
          currentCount={institutes.length}
          labels={{
            loadMore: t('pagination.loadMore'),
            showing: t('pagination.showing'),
            of: t('pagination.of'),
          }}
        />
      )}
    </div>
  );
}

function useInstituteColumns(withGroup: boolean) {
  const t = useTranslations('resellerInstitutes.columns');
  const resolveI18n = useI18nField();
  const { formatDistance } = useFormatDate();

  return React.useMemo<ColumnDef<ResellerInstituteNode>[]>(() => {
    const group: ColumnDef<ResellerInstituteNode> = {
      id: 'group',
      header: t('group'),
      cell: ({ row }) => (
        <span className="text-sm text-muted-foreground">{row.original.group?.name ?? DASH}</span>
      ),
    };
    return [
      {
        accessorKey: 'name',
        header: t('name'),
        cell: ({ row }) => (
          <span className="font-medium" data-testid={resellerInstitutes.nameCell(row.original.id)}>
            {resolveI18n(row.original.name)}
          </span>
        ),
      },
      {
        accessorKey: 'code',
        header: t('code'),
        cell: ({ row }) => (
          <span className="font-mono text-xs text-muted-foreground">
            {row.original.code ?? DASH}
          </span>
        ),
      },
      {
        accessorKey: 'type',
        header: t('type'),
        cell: ({ row }) => <InstituteTypeBadge type={row.original.type} />,
      },
      {
        accessorKey: 'status',
        header: t('status'),
        cell: ({ row }) => <InstituteStatusBadge status={row.original.status} />,
      },
      ...(withGroup ? [group] : []),
      {
        accessorKey: 'createdAt',
        header: t('createdAt'),
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {formatDistance(new Date(row.original.createdAt), new Date())}
          </span>
        ),
      },
    ];
  }, [t, resolveI18n, formatDistance, withGroup]);
}
