'use client';

import { testIds } from '@roviq/ui/testing/testid-registry';
import { type RowData, useTable } from '@tanstack/react-table';
import type { ReactNode } from 'react';
import { Card } from '../ui/card';
import { DataTable, type DataTableProps } from './data-table';
import { dataTableFeatures } from './data-table-features';

export interface ResponsiveDataTableProps<TData extends RowData> extends DataTableProps<TData> {
  /**
   * Optional render prop for the mobile (below `sm`) breakpoint. When
   * provided, rows are rendered as a stacked vertical list of `<Card>`s
   * instead of a table on small viewports. Each card's content is whatever
   * this function returns for the row. When omitted, the regular
   * `<DataTable>` renders at every breakpoint.
   *
   * Both renderings stay in the DOM and are toggled with Tailwind
   * responsive classes (`hidden sm:block` / `sm:hidden block`) so this is
   * SSR-safe and avoids JS-driven viewport detection. `emptyState` is
   * rendered once, for both. A card opens its row with a link of its own
   * (`DataCard`'s `href`); `onRowClick` belongs to the table.
   */
  mobileCard?: (row: TData) => ReactNode;
  /** Shown above the cards while there are rows, such as "select all". */
  mobileHeader?: ReactNode;
}

const { responsiveDataTable } = testIds;

export function ResponsiveDataTable<TData extends RowData>({
  mobileCard,
  mobileHeader,
  ...dataTableProps
}: ResponsiveDataTableProps<TData>) {
  const {
    columns,
    data,
    isLoading,
    emptyMessage,
    emptyState,
    getRowId,
    skeletonRows = 0,
  } = dataTableProps;

  // Build a parallel TanStack table only to obtain stable row ids that
  // match the desktop `<DataTable>` rendering. Cheap because rows are
  // already in memory and we're not subscribing to any state.
  const mobileTable = useTable({
    features: dataTableFeatures,
    data,
    columns,
    getRowId,
  });

  if (!mobileCard) {
    return (
      <div data-testid={responsiveDataTable.root}>
        <DataTable {...dataTableProps} />
      </div>
    );
  }

  const rows = mobileTable.getRowModel().rows;
  const showSkeleton = isLoading && skeletonRows > 0 && data.length === 0;
  const showSpinner = isLoading && !showSkeleton;

  // One rendering of the empty state: its buttons and test ids must not exist twice.
  if (rows.length === 0 && !isLoading && emptyState) {
    return (
      <div
        data-testid={responsiveDataTable.root}
        className="max-sm:[&_td]:whitespace-normal max-sm:[&_thead]:hidden"
      >
        <DataTable {...dataTableProps} />
      </div>
    );
  }

  return (
    <div data-testid={responsiveDataTable.root}>
      {/* Desktop: regular table at sm+ */}
      <div className="hidden sm:block">
        <DataTable {...dataTableProps} />
      </div>

      {/* Mobile: stacked card list below sm */}
      <div className="block sm:hidden space-y-3" data-testid={responsiveDataTable.mobile}>
        {showSpinner ? (
          <Card className="p-4">
            <div className="flex items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            </div>
          </Card>
        ) : showSkeleton ? (
          Array.from({ length: skeletonRows }).map((_, index) => (
            <Card
              // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton cards with no identity
              key={`responsive-skeleton-${index}`}
              className="p-4"
              data-testid={responsiveDataTable.skeleton(index)}
            >
              <div className="space-y-2">
                <div className="h-4 w-3/4 animate-pulse rounded-md bg-muted" />
                <div className="h-4 w-1/2 animate-pulse rounded-md bg-muted" />
              </div>
            </Card>
          ))
        ) : rows.length > 0 ? (
          <>
            {mobileHeader}
            {rows.map((row) => (
              <Card
                key={row.id}
                className="relative p-4"
                data-testid={responsiveDataTable.card(row.id)}
              >
                {mobileCard(row.original)}
              </Card>
            ))}
          </>
        ) : (
          <Card className="p-4 text-center text-muted-foreground">
            {emptyMessage ?? 'No results.'}
          </Card>
        )}
      </div>
    </div>
  );
}
