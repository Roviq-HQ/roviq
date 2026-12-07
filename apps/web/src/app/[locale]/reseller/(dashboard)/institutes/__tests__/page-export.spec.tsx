import '@testing-library/jest-dom/vitest';
import type { ResellerInstituteFilterInput } from '@roviq/graphql/generated';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en/resellerInstitutes.json';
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

const ACTIVE = vi.hoisted(() => ({
  id: 'i1',
  name: { en: 'Saraswati Vidya Mandir', hi: 'सरस्वती विद्या मंदिर' },
  code: 'SVM-1',
  type: 'SCHOOL',
  status: 'ACTIVE',
  group: { id: 'g1', name: 'Sunrise Trust' },
  createdAt: '2026-01-05T10:00:00.000Z',
}));
const PENDING = vi.hoisted(() => ({
  id: 'i2',
  name: { en: 'Bright Coaching' },
  code: null,
  type: 'COACHING',
  status: 'PENDING_APPROVAL',
  group: null,
  createdAt: '2026-02-10T10:00:00.000Z',
}));
// One result object per status, as Apollo keeps the same rows between renders.
const results = vi.hoisted(() => {
  const result = (institutes: unknown[]) => ({
    institutes,
    totalCount: institutes.length,
    hasNextPage: false,
    loading: false,
    loadMore: () => undefined,
    refetch: () => undefined,
    refresh: () => undefined,
  });
  return {
    all: result([ACTIVE, PENDING]),
    ACTIVE: result([ACTIVE]),
    PENDING_APPROVAL: result([PENDING]),
    SUSPENDED: result([]),
  };
});
const list = vi.hoisted(() => ({
  use: vi.fn((filter: ResellerInstituteFilterInput) => {
    const status = filter.status as keyof typeof results | undefined;
    return status ? results[status] : results.all;
  }),
}));
vi.mock('../use-reseller-institutes', () => ({ useResellerInstitutes: list.use }));
vi.mock('../use-reseller-groups', () => ({
  useResellerGroupOptions: () => ({ options: [], loading: false }),
  useResellerGroupName: () => ({ name: null, isGone: false }),
  useResellerGroupPages: () => ({
    groups: [],
    hasNextPage: false,
    loading: false,
    loadMore: vi.fn(),
    refetch: vi.fn(),
  }),
}));

import ResellerInstitutesPage from '../page';

const ids = testIds.resellerInstitutes;

function setup(searchParams = '', locale: 'en' | 'hi' = 'en') {
  renderWithProviders(
    <NuqsTestingAdapter searchParams={searchParams} hasMemory>
      <ResellerInstitutesPage />
    </NuqsTestingAdapter>,
    { locale },
  );
}

async function exportedCsv() {
  await waitFor(() => expect(screen.getByTestId(ids.exportBtn)).toBeEnabled());
  await userEvent.click(screen.getByTestId(ids.exportBtn));
  expect(downloadCsv).toHaveBeenCalledOnce();
  const [filename, csv] = downloadCsv.mock.calls[0] as [string, string];
  return { filename, csv, table: parseCsv(csv) };
}

beforeEach(() => downloadCsv.mockClear());

describe('Reseller institutes CSV export', () => {
  it('writes the list columns and the rows the status filter returned', async () => {
    setup('?status=ACTIVE');
    expect(list.use.mock.lastCall?.[0]).toEqual({ status: 'ACTIVE' });

    const { filename, csv, table } = await exportedCsv();

    expect(filename).toMatch(/^institutes-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(table).toEqual([
      [
        messages.columns.name,
        messages.columns.code,
        messages.columns.type,
        messages.columns.status,
        messages.columns.group,
        messages.columns.createdAt,
      ],
      [
        'Saraswati Vidya Mandir',
        'SVM-1',
        messages.types.SCHOOL,
        messages.statuses.ACTIVE,
        'Sunrise Trust',
        '05/01/2026',
      ],
    ]);
  });

  it('writes the name in the reader’s language', async () => {
    setup('?status=ACTIVE', 'hi');
    const { table } = await exportedCsv();
    expect(table[1][0]).toBe('सरस्वती विद्या मंदिर');
  });

  it('writes the rows of the pending tab', async () => {
    setup('?tab=pending');
    const { filename, table } = await exportedCsv();

    expect(filename).toMatch(/^institutes-pending-approval-/);
    expect(table.slice(1)).toEqual([
      [
        'Bright Coaching',
        '',
        messages.types.COACHING,
        messages.statuses.PENDING_APPROVAL,
        '',
        '10/02/2026',
      ],
    ]);
  });

  it('cannot export an empty list', () => {
    setup('?status=SUSPENDED');
    expect(screen.getByTestId(ids.exportBtn)).toBeDisabled();
  });

  it('offers no export in the grouped view, which loads each group on its own', () => {
    setup('?view=grouped');
    expect(screen.queryByTestId(ids.exportBtn)).not.toBeInTheDocument();
  });
});
