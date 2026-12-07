import '@testing-library/jest-dom/vitest';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../../messages/en/students.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';

const { instituteStudents: ids, institutePeople } = testIds;
const copy = messagesEn.rollNumbers.field;

const { updateMock } = vi.hoisted(() => ({ updateMock: vi.fn() }));

vi.mock('../use-students', () => ({
  useUpdateStudentRollNumber: () => [updateMock, { loading: false }],
  useStudent: (id: string) => ({
    data: { getStudent: { id, firstName: { en: 'Zoya' }, lastName: { en: 'Khan' } } },
  }),
}));

// The shared setup renders `Link` as null; the holder link's href is asserted here.
vi.mock('next-intl/navigation', () => ({
  createNavigation: () => ({
    Link: ({ href, children, ...rest }: React.ComponentProps<'a'>) => (
      <a href={href} {...rest}>
        {children}
      </a>
    ),
    redirect: vi.fn(),
    usePathname: vi.fn(() => '/'),
    useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() })),
    getPathname: vi.fn(() => '/'),
  }),
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { RollNumberForm } from '../[id]/roll-number-form';

const graphQLError = (code: string, extra: Record<string, string> = {}) =>
  new CombinedGraphQLErrors({
    errors: [{ message: 'raw server text', extensions: { code, ...extra } }],
  });

function renderForm(rollNumber: string | null = '7') {
  renderWithProviders(<RollNumberForm record={{ id: 'sa-1', rollNumber, version: 4 }} />);
  return screen.getByTestId(ids.detailRollNumberInput);
}

async function typeAndSave(input: HTMLElement, value: string) {
  await userEvent.clear(input);
  if (value) await userEvent.type(input, value);
  await userEvent.click(screen.getByTestId(ids.detailRollNumberSaveBtn));
}

describe('RollNumberForm', () => {
  beforeEach(() => {
    updateMock.mockReset();
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
  });

  it('shows the present roll number', () => {
    expect(renderForm('7')).toHaveValue('7');
  });

  it('saves the trimmed number with the record version', async () => {
    updateMock.mockResolvedValue({ data: { updateStudentRollNumber: { id: 'sa-1' } } });
    const input = renderForm();

    await typeAndSave(input, ' 12 ');

    await vi.waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith({
        variables: { input: { studentAcademicId: 'sa-1', rollNumber: '12', version: 4 } },
      }),
    );
    expect(toast.success).toHaveBeenCalledWith(copy.saved.replace('{rollNumber}', '12'));
  });

  it('removes the number when the field is emptied', async () => {
    updateMock.mockResolvedValue({ data: { updateStudentRollNumber: { id: 'sa-1' } } });
    const input = renderForm();

    await typeAndSave(input, '');

    await vi.waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith({
        variables: { input: { studentAcademicId: 'sa-1', rollNumber: null, version: 4 } },
      }),
    );
    expect(toast.success).toHaveBeenCalledWith(copy.removed);
  });

  it('refuses symbols and spaces before sending', async () => {
    const input = renderForm();

    await userEvent.clear(input);
    await userEvent.type(input, 'A-1');
    await userEvent.tab();

    expect(await screen.findByTestId(ids.detailRollNumberError)).toHaveTextContent(copy.invalid);
    await userEvent.click(screen.getByTestId(ids.detailRollNumberSaveBtn));
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('names and links the student who holds a taken number, under the field', async () => {
    updateMock.mockRejectedValue(
      graphQLError('ROLL_NUMBER_TAKEN', { holderStudentProfileId: 'stu-zoya' }),
    );
    const input = renderForm();

    await typeAndSave(input, '3');

    expect(await screen.findByTestId(ids.detailRollNumberError)).toHaveTextContent(
      copy.taken.replace('{rollNumber}', '3'),
    );
    const holder = screen.getByTestId(ids.detailRollNumberHolder);
    expect(holder).toHaveTextContent('Zoya Khan');
    expect(screen.getByTestId(institutePeople.personLink('student', 'stu-zoya'))).toHaveAttribute(
      'href',
      expect.stringContaining('/people/students/stu-zoya'),
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each(['ACADEMIC_YEAR_CLOSED', 'CONCURRENT_MODIFICATION', 'FORBIDDEN'] as const)(
    'shows the copy for %s above the save button, not in a toast',
    async (code) => {
      updateMock.mockRejectedValue(graphQLError(code));
      const input = renderForm();

      await typeAndSave(input, '3');

      expect(await screen.findByText(copy.errors[code].body)).toBeInTheDocument();
      expect(screen.queryByText('raw server text')).toBeNull();
      expect(screen.queryByTestId(ids.detailRollNumberHolder)).toBeNull();
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  it('shows the general copy for a code it has none for', async () => {
    updateMock.mockRejectedValue(graphQLError('INTERNAL_SERVER_ERROR'));
    const input = renderForm();

    await typeAndSave(input, '3');

    expect(await screen.findByText(copy.errors.UNKNOWN.body)).toBeInTheDocument();
  });
});
