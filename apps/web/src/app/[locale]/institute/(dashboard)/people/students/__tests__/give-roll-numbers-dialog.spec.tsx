import '@testing-library/jest-dom/vitest';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../../messages/en/students.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';

const { instituteStudents: ids } = testIds;
const copy = messagesEn.rollNumbers;

const { renumberMock, countState } = vi.hoisted(() => ({
  renumberMock: vi.fn(),
  countState: { count: 3 as number | null },
}));

vi.mock('../use-students', () => ({
  useRenumberSectionRollNumbers: () => [renumberMock, { loading: false }],
  useSectionEnrolledCount: () => ({ count: countState.count }),
}));

vi.mock('../../../../../../../hooks/use-media-query', () => ({
  useMediaQuery: () => false,
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { GiveRollNumbersDialog } from '../give-roll-numbers-dialog';

const graphQLError = (code: string) =>
  new CombinedGraphQLErrors({ errors: [{ message: 'raw server text', extensions: { code } }] });

function renderDialog() {
  const onOpenChange = vi.fn();
  renderWithProviders(
    <GiveRollNumbersDialog
      open
      onOpenChange={onOpenChange}
      sectionId="sec-5a"
      academicYearId="year-2026"
      sectionLabel="Class 5 · 5-A"
    />,
  );
  return { onOpenChange };
}

describe('GiveRollNumbersDialog', () => {
  beforeEach(() => {
    renumberMock.mockReset();
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
    countState.count = 3;
  });

  it('says how many enrolled students will get a number', () => {
    renderDialog();
    expect(screen.getByTestId(ids.giveRollNumbersCount)).toHaveTextContent('3');
  });

  it('says it is still counting while the count loads', () => {
    countState.count = null;
    renderDialog();
    expect(screen.getByTestId(ids.giveRollNumbersCount)).toHaveTextContent(copy.counting);
  });

  it('orders by name unless another order is chosen', async () => {
    renumberMock.mockResolvedValue({ data: { renumberSectionRollNumbers: 3 } });
    renderDialog();

    expect(screen.getByTestId(ids.giveRollNumbersOrderOption('NAME'))).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await userEvent.click(screen.getByTestId(ids.giveRollNumbersOrderOption('GIRLS_FIRST')));
    expect(screen.getByTestId(ids.giveRollNumbersOrderOption('GIRLS_FIRST'))).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await userEvent.click(screen.getByTestId(ids.giveRollNumbersConfirmBtn));

    expect(renumberMock).toHaveBeenCalledWith({
      variables: {
        input: { sectionId: 'sec-5a', academicYearId: 'year-2026', order: 'GIRLS_FIRST' },
      },
    });
  });

  it('reports the count given and closes on success', async () => {
    renumberMock.mockResolvedValue({ data: { renumberSectionRollNumbers: 3 } });
    const { onOpenChange } = renderDialog();

    await userEvent.click(screen.getByTestId(ids.giveRollNumbersConfirmBtn));

    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.success).mock.calls[0][0]).toContain('Class 5 · 5-A');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it.each(['ROLL_NUMBER_TAKEN', 'ACADEMIC_YEAR_CLOSED', 'FORBIDDEN', 'SECTION_NOT_FOUND'] as const)(
    'shows the copy for %s in the dialog, not in a toast',
    async (code) => {
      renumberMock.mockRejectedValue(graphQLError(code));
      const { onOpenChange } = renderDialog();

      await userEvent.click(screen.getByTestId(ids.giveRollNumbersConfirmBtn));

      const alert = await screen.findByTestId(ids.giveRollNumbersError);
      expect(alert).toHaveTextContent(copy.errors[code].body);
      expect(alert).not.toHaveTextContent('raw server text');
      expect(toast.error).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
    },
  );

  it('shows the general copy for a code it has none for', async () => {
    renumberMock.mockRejectedValue(graphQLError('INTERNAL_SERVER_ERROR'));
    renderDialog();

    await userEvent.click(screen.getByTestId(ids.giveRollNumbersConfirmBtn));

    expect(await screen.findByTestId(ids.giveRollNumbersError)).toHaveTextContent(
      copy.errors.UNKNOWN.body,
    );
  });
});
