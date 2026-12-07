import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en/instituteGroups.json';
import { parseCsv } from '../../../../../../__test-utils__/parse-csv';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';

vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>();
  return { ...actual, useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) };
});

const downloadCsv = vi.hoisted(() => vi.fn());
vi.mock('@web/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@web/lib/csv')>()),
  downloadCsv,
}));

const groups = vi.hoisted(() => ({ use: vi.fn() }));
vi.mock('../use-institute-groups', () => ({ useInstituteGroups: groups.use }));

import InstituteGroupsPage from '../page';

const ids = testIds.adminInstituteGroups;

const loaded = (rows: unknown[]) => ({
  groups: rows,
  totalCount: 3,
  hasNextPage: true,
  loading: false,
  loadMore: vi.fn(),
});

beforeEach(() => {
  downloadCsv.mockClear();
  groups.use.mockReturnValue(
    loaded([
      {
        id: 'g1',
        name: 'Saraswati Trust',
        code: 'saraswati',
        type: 'TRUST',
        status: 'ACTIVE',
        registrationNumber: 'REG/2020/1',
      },
      {
        id: 'g2',
        name: '=Formula Society',
        code: 'formula',
        type: 'SOCIETY',
        status: 'SUSPENDED',
        registrationNumber: null,
      },
    ]),
  );
});

describe('Admin institute groups CSV export', () => {
  it('writes the table columns for the rows loaded so far', async () => {
    renderWithProviders(<InstituteGroupsPage />);
    await userEvent.click(screen.getByTestId(ids.exportBtn));

    const [filename, csv] = downloadCsv.mock.calls[0] as [string, string];
    expect(filename).toMatch(/^institute-groups-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(parseCsv(csv)).toEqual([
      [messages.name, messages.code, messages.type, messages.registrationNumber, messages.status],
      [
        'Saraswati Trust',
        'saraswati',
        messages.types.TRUST,
        'REG/2020/1',
        messages.statuses.ACTIVE,
      ],
      // A spreadsheet would run a cell starting with "=" as a formula.
      ["'=Formula Society", 'formula', messages.types.SOCIETY, '', messages.statuses.SUSPENDED],
    ]);
  });

  it('cannot export before any group is loaded', () => {
    groups.use.mockReturnValue(loaded([]));
    renderWithProviders(<InstituteGroupsPage />);
    expect(screen.getByTestId(ids.exportBtn)).toBeDisabled();
  });
});
