import {
  type CellData,
  type ColumnDef,
  createColumnHelper,
  createExpandedRowModel,
  type Row,
  type RowData,
  rowExpandingFeature,
  tableFeatures,
} from '@tanstack/react-table';

/** The one TanStack Table setup every `DataTable` uses: only row expansion is enabled. */
export const dataTableFeatures = tableFeatures({
  rowExpandingFeature,
  expandedRowModel: createExpandedRowModel(),
});

export type DataTableFeatures = typeof dataTableFeatures;

export type DataTableColumn<TData extends RowData, TValue extends CellData = CellData> = ColumnDef<
  DataTableFeatures,
  TData,
  TValue
>;

export type DataTableRow<TData extends RowData> = Row<DataTableFeatures, TData>;

export function createDataTableColumnHelper<TData extends RowData>() {
  return createColumnHelper<DataTableFeatures, TData>();
}
