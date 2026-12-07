import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en/resellerInstitutes.json';
import { parseCsv } from '../../../../../../__test-utils__/parse-csv';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';

const downloadCsv = vi.hoisted(() => vi.fn());
vi.mock('@web/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@web/lib/csv')>()),
  downloadCsv,
}));

vi.mock('@roviq/auth', () => ({ useAuth: () => ({ user: { resellerId: 'r1' } }) }));

const groups = vi.hoisted(() => ({ use: vi.fn() }));
vi.mock('../../institutes/use-reseller-institutes', () => ({
  useResellerInstituteGroups: groups.use,
  useResellerCreateInstituteGroup: () => [vi.fn(), { loading: false }],
  useResellerInstitutes: () => ({ institutes: [] }),
  useResellerAddInstituteToGroup: () => [vi.fn(), { loading: false }],
  useResellerRemoveInstituteFromGroup: () => [vi.fn(), { loading: false }],
}));

import InstituteGroupsPage from '../page';

const ids = testIds.resellerGroups;
const copy = messages.groups;

const loaded = (nodes: unknown[]) => ({
  data: { resellerListInstituteGroups: { edges: nodes.map((node) => ({ node })) } },
  loading: false,
});

beforeEach(() => {
  downloadCsv.mockClear();
  groups.use.mockReturnValue(
    loaded([
      {
        id: 'g1',
        name: 'Sunrise Trust',
        code: 'sunrise',
        type: 'TRUST',
        registrationNumber: 'REG-1',
        instituteCount: 2,
        resellerId: 'r1',
      },
      {
        id: 'g2',
        name: 'City Chain',
        code: 'city',
        type: 'CHAIN',
        registrationNumber: null,
        instituteCount: null,
        resellerId: null,
      },
    ]),
  );
});

describe('Reseller institute groups CSV export', () => {
  it('writes the table columns for the listed groups', async () => {
    renderWithProviders(<InstituteGroupsPage />);
    await userEvent.click(screen.getByTestId(ids.exportBtn));

    const [filename, csv] = downloadCsv.mock.calls[0] as [string, string];
    expect(filename).toMatch(/^institute-groups-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(parseCsv(csv)).toEqual([
      [
        copy.columns.name,
        copy.columns.code,
        copy.columns.type,
        copy.registrationNumber,
        copy.columns.count,
      ],
      ['Sunrise Trust', 'sunrise', copy.types.TRUST, 'REG-1', '2'],
      ['City Chain', 'city', copy.types.CHAIN, '', '0'],
    ]);
  });

  it('cannot export when there is no group', () => {
    groups.use.mockReturnValue(loaded([]));
    renderWithProviders(<InstituteGroupsPage />);
    expect(screen.getByTestId(ids.exportBtn)).toBeDisabled();
  });
});
