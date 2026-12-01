import '@testing-library/jest-dom/vitest';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { AcademicYearStatus } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import type { AcademicYear } from '../use-academic-years';

const { instituteAcademicYears: ids } = testIds;

const archiveYearMock = vi.fn();
const deleteYearMock = vi.fn();
const yearsState: { years: AcademicYear[] } = { years: [] };

vi.mock('../use-academic-years', () => ({
  useAcademicYears: () => ({ years: yearsState.years, loading: false }),
  useArchiveAcademicYear: () => ({ archiveYear: archiveYearMock, loading: false }),
  useDeleteAcademicYear: () => ({ deleteYear: deleteYearMock, loading: false }),
}));
vi.mock('../activate-year-dialog', () => ({ ActivateYearDialog: () => null }));
vi.mock('../create-year-dialog', () => ({ CreateYearDialog: () => null }));
vi.mock('../edit-year-sheet', () => ({ EditYearSheet: () => null }));
vi.mock('@web/components/pickers/academic-year-picker', () => ({
  AcademicYearSelector: () => null,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import AcademicYearsPage from '../page';

const COMPLETING = year('year-2025', '2025-26', AcademicYearStatus.COMPLETING);
const PLANNING = year('year-2027', '2027-28', AcademicYearStatus.PLANNING);

function year(id: string, label: string, status: AcademicYear['status']): AcademicYear {
  return {
    id,
    label,
    status,
    isActive: false,
    startDate: `${label.slice(0, 4)}-04-01`,
    endDate: `${Number(label.slice(0, 4)) + 1}-03-31`,
    termStructure: [],
    boardExamDates: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  } as AcademicYear;
}

const refusal = (code?: string) =>
  new CombinedGraphQLErrors({
    errors: [{ message: 'raw server text', extensions: code ? { code } : {} }],
  });

async function confirmArchive() {
  renderWithProviders(<AcademicYearsPage />);
  await userEvent.click(screen.getByTestId(ids.archiveBtn(COMPLETING.id)));
  await userEvent.click(await screen.findByTestId(ids.archiveConfirmBtn));
}

async function confirmDelete() {
  renderWithProviders(<AcademicYearsPage />);
  await userEvent.click(screen.getByTestId(ids.deleteBtn(PLANNING.id)));
  await userEvent.click(await screen.findByTestId(ids.deleteConfirmBtn));
}

describe('AcademicYearsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    yearsState.years = [COMPLETING, PLANNING];
  });

  it.each([
    ['INVALID_STATE_TRANSITION', 'This status change is not allowed from the current state.'],
    ['ACADEMIC_YEAR_NOT_FOUND', 'That academic year was not found. Refresh and try again.'],
    [undefined, 'An unexpected error occurred. Please try again.'],
  ])('should show the translated message when an archive fails with %s', async (code, copy) => {
    archiveYearMock.mockRejectedValue(refusal(code));
    await confirmArchive();

    expect(archiveYearMock).toHaveBeenCalledWith(COMPLETING.id);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(copy);
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByTestId(ids.archiveDialog)).toBeInTheDocument();
  });

  it.each([
    ['NOT_FOUND', 'This item no longer exists. Refresh the page.'],
    ['FORBIDDEN', expect.not.stringContaining('raw server text')],
    [undefined, 'An unexpected error occurred. Please try again.'],
  ])('should show the translated message when a delete fails with %s', async (code, copy) => {
    deleteYearMock.mockRejectedValue(refusal(code));
    await confirmDelete();

    expect(deleteYearMock).toHaveBeenCalledWith(PLANNING.id);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(copy);
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByTestId(ids.deleteDialog)).toBeInTheDocument();
  });

  it('should close the dialog and confirm by the year label when it succeeds', async () => {
    archiveYearMock.mockResolvedValue(undefined);
    await confirmArchive();

    expect(toast.success).toHaveBeenCalledWith('2025-26 has been archived');
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.queryByTestId(ids.archiveDialog)).not.toBeInTheDocument();
  });
});
