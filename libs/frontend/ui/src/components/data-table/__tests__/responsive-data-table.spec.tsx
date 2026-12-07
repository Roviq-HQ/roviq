import type { DataTableColumn } from '../data-table-features';
import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResponsiveDataTable } from '../responsive-data-table';

const { responsiveDataTable } = testIds;

afterEach(cleanup);

interface TestRow {
  id: number;
  name: string;
}

const columns: DataTableColumn<TestRow, unknown>[] = [
  { accessorKey: 'id', header: 'ID' },
  { accessorKey: 'name', header: 'Name' },
];

const data: TestRow[] = [
  { id: 1, name: 'Alice' },
  { id: 2, name: 'Bob' },
];

describe('ResponsiveDataTable', () => {
  it('renders the wrapper with the responsive testid', () => {
    render(<ResponsiveDataTable columns={columns} data={data} />);
    expect(screen.getByTestId(responsiveDataTable.root)).toBeInTheDocument();
  });

  it('renders only the desktop table when mobileCard is not provided', () => {
    render(<ResponsiveDataTable columns={columns} data={data} />);

    // Table content is in the DOM (rendered by the underlying DataTable)
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();

    // No mobile container at all
    expect(screen.queryByTestId(responsiveDataTable.mobile)).not.toBeInTheDocument();
  });

  it('renders both the table and the mobile card list when mobileCard is provided', () => {
    render(
      <ResponsiveDataTable
        columns={columns}
        data={data}
        mobileCard={(row) => <div>card-{row.name}</div>}
      />,
    );

    // Mobile container present
    const mobileContainer = screen.getByTestId(responsiveDataTable.mobile);
    expect(mobileContainer).toBeInTheDocument();
    // Tailwind classes toggle visibility — both renderings stay in DOM
    expect(mobileContainer.className).toContain('sm:hidden');

    // Each row has a card with a stable testid
    expect(screen.getByTestId(responsiveDataTable.card('0'))).toBeInTheDocument();
    expect(screen.getByTestId(responsiveDataTable.card('1'))).toBeInTheDocument();

    // Card content from the render prop is present
    expect(screen.getByText('card-Alice')).toBeInTheDocument();
    expect(screen.getByText('card-Bob')).toBeInTheDocument();

    // Desktop table content also still in the DOM (hidden via CSS)
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
  });

  it('renders empty fallback inside mobile when no rows and mobileCard provided', () => {
    render(
      <ResponsiveDataTable
        columns={columns}
        data={[]}
        emptyMessage="Nothing here"
        mobileCard={(row: TestRow) => <div>card-{row.name}</div>}
      />,
    );

    const mobileContainer = screen.getByTestId(responsiveDataTable.mobile);
    expect(mobileContainer).toBeInTheDocument();
    // Mobile fallback message
    expect(mobileContainer.textContent).toContain('Nothing here');
    // No row cards rendered
    expect(screen.queryByTestId(responsiveDataTable.card('0'))).not.toBeInTheDocument();
  });

  it('renders the empty state once, so its buttons exist once', () => {
    render(
      <ResponsiveDataTable
        columns={columns}
        data={[]}
        emptyState={<button type="button">Add the first</button>}
        mobileCard={(row: TestRow) => <div>card-{row.name}</div>}
        mobileHeader={<div>Select all</div>}
      />,
    );
    expect(screen.getAllByRole('button', { name: 'Add the first' })).toHaveLength(1);
    expect(screen.queryByTestId(responsiveDataTable.mobile)).not.toBeInTheDocument();
    expect(screen.queryByText('Select all')).not.toBeInTheDocument();
  });

  it('shows the header above the cards and takes row ids from getRowId', () => {
    render(
      <ResponsiveDataTable
        columns={columns}
        data={data}
        getRowId={(row) => `row-${row.id}`}
        mobileCard={(row) => <div>card-{row.name}</div>}
        mobileHeader={<div>Select all</div>}
      />,
    );
    expect(screen.getByText('Select all')).toBeInTheDocument();
    expect(screen.getByTestId(responsiveDataTable.card('row-2'))).toHaveTextContent('card-Bob');
  });

  it('leaves opening a row to the card, so one tap navigates once', async () => {
    const onRowClick = vi.fn();
    render(
      <ResponsiveDataTable
        columns={columns}
        data={data}
        onRowClick={onRowClick}
        mobileCard={(row) => <div>card-{row.name}</div>}
      />,
    );
    await userEvent.click(screen.getByText('card-Alice'));
    expect(onRowClick).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText('Alice'));
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });
});
