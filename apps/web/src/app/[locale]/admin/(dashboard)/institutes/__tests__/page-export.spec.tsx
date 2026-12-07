import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en/adminInstitutes.json';
import { parseCsv } from '../../../../../../__test-utils__/parse-csv';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';

const fixture = vi.hoisted(() => ({
  rows: [
    {
      id: 'i1',
      name: { en: 'Saraswati Vidya Mandir', hi: 'सरस्वती विद्या मंदिर' },
      code: 'SVM-1',
      type: 'SCHOOL',
      status: 'ACTIVE',
      resellerName: 'Acme Partners',
      groupName: 'Saraswati Trust',
      affiliations: [{ id: 'a1', board: 'cbse', affiliationStatus: 'ACTIVE' }],
      createdAt: '2026-01-05T10:00:00.000Z',
    },
    {
      id: 'i2',
      name: { en: 'Bright Coaching' },
      code: null,
      type: 'COACHING',
      status: 'PENDING_APPROVAL',
      resellerName: 'Acme Partners',
      groupName: null,
      affiliations: [],
      createdAt: '2026-02-10T10:00:00.000Z',
    },
  ],
}));
const downloadCsv = vi.hoisted(() => vi.fn());
const useInstitutes = vi.hoisted(() =>
  vi.fn(({ filter }: { filter?: { status?: string[] } }) => ({
    institutes: fixture.rows.filter((row) => !filter?.status || filter.status.includes(row.status)),
    totalCount: 2,
    hasNextPage: false,
    loading: false,
    loadMore: vi.fn(),
    refetch: vi.fn(),
  })),
);

vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>();
  return { ...actual, useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) };
});
vi.mock('@web/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@web/lib/csv')>()),
  downloadCsv,
}));
vi.mock('../institute-filters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../institute-filters')>()),
  InstituteFilters: () => null,
}));
vi.mock('../deleted-institutes-dialog', () => ({ DeletedInstitutesDialog: () => null }));
vi.mock('../use-institutes', () => ({
  useInstitutes,
  useAdminInstituteCreated: () => ({ data: undefined }),
  useAdminInstituteApprovalRequested: () => ({ data: undefined }),
  useApproveInstitute: () => [vi.fn()],
  useRejectInstitute: () => [vi.fn()],
}));

import InstitutesPage from '../page';

const { adminInstitutes } = testIds;

function renderPage(searchParams = '', locale: 'en' | 'hi' = 'en') {
  return renderWithProviders(
    <NuqsTestingAdapter searchParams={searchParams}>
      <InstitutesPage />
    </NuqsTestingAdapter>,
    { locale },
  );
}

async function exportedCsv() {
  await userEvent.click(screen.getByTestId(adminInstitutes.exportBtn));
  expect(downloadCsv).toHaveBeenCalledOnce();
  const [filename, csv] = downloadCsv.mock.calls[0] as [string, string];
  return { filename, csv, table: parseCsv(csv) };
}

describe('Admin institutes CSV export', () => {
  beforeEach(() => downloadCsv.mockClear());

  it('writes the list columns and the rows the status filter returned', async () => {
    renderPage('?status=ACTIVE');
    expect(useInstitutes).toHaveBeenLastCalledWith({ filter: { status: ['ACTIVE'] } });

    const { filename, csv, table } = await exportedCsv();

    expect(filename).toMatch(/^institutes-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(table[0]).toEqual(Object.values(messages.columns));
    expect(table[1]).toEqual([
      'Saraswati Vidya Mandir',
      'SVM-1',
      messages.types.SCHOOL,
      messages.statuses.ACTIVE,
      'Acme Partners',
      'Saraswati Trust',
      'CBSE',
      '05/01/2026',
    ]);
    expect(table).toHaveLength(2);
  });

  it('writes the name in the reader’s language', async () => {
    renderPage('?status=ACTIVE', 'hi');
    const { table } = await exportedCsv();
    expect(table[1][0]).toBe('सरस्वती विद्या मंदिर');
  });

  it('cannot export an empty list', () => {
    renderPage('?status=SUSPENDED');
    expect(screen.getByTestId(adminInstitutes.exportBtn)).toBeDisabled();
  });

  it('writes the pending tab’s own columns', async () => {
    renderPage('?tab=pendingApproval');
    const { filename, table } = await exportedCsv();

    expect(filename).toMatch(/^institutes-pending-approval-/);
    expect(table).toEqual([
      [
        messages.approval.columns.name,
        messages.approval.columns.reseller,
        messages.approval.columns.requestedDate,
      ],
      ['Bright Coaching', 'Acme Partners', '10/02/2026'],
    ]);
  });
});
