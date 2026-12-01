import '@testing-library/jest-dom/vitest';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import type { RawRuleOf } from '@casl/ability';
import { type AppAbility, GenderRestriction } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en/academics.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import type { Section } from '../use-academics';
import type { ClassTeacher } from '../use-class-teacher';

const { instituteAcademics: ids } = testIds;
const copy = messages.classTeacherPicker;

const setClassTeacher = vi.fn();
const refetch = vi.fn();
const optionsState: { options: ClassTeacher[]; loading: boolean; error: Error | undefined } = {
  options: [],
  loading: false,
  error: undefined,
};
const opened = vi.fn();

vi.mock('../use-class-teacher', () => ({
  useClassTeacherOptions: (open: boolean) => {
    opened(open);
    return { ...optionsState, refetch };
  },
  useSetClassTeacher: () => ({ setClassTeacher, loading: false }),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ClassTeacherCell } from '../class-teacher-cell';

const MEERA: ClassTeacher = {
  membershipId: 'mem-meera',
  firstName: { en: 'Meera' },
  lastName: { en: 'Rao' },
};
const ARJUN: ClassTeacher = {
  membershipId: 'mem-arjun',
  firstName: { en: 'Arjun' },
  lastName: null,
};

function section(teacher: ClassTeacher | null, classTeacherId = teacher?.membershipId): Section {
  return {
    __typename: 'SectionModel',
    id: 'sec-a',
    name: { en: 'A' },
    displayLabel: 'Class 6-A',
    displayOrder: 1,
    standardId: 'std-6',
    academicYearId: 'year-2026',
    batchStatus: null,
    capacity: 40,
    classTeacherId: classTeacherId ?? null,
    classTeacher: teacher && { __typename: 'ClassTeacherModel', ...teacher },
    currentStrength: 12,
    endTime: null,
    startTime: null,
    genderRestriction: GenderRestriction.CO_ED,
    mediumOfInstruction: null,
    room: null,
    shift: null,
    stream: null,
    createdAt: '2026-04-01T00:00:00Z',
    updatedAt: '2026-04-01T00:00:00Z',
  };
}

const MANAGES: RawRuleOf<AppAbility>[] = [{ action: 'update', subject: 'Section' }];
const READS: RawRuleOf<AppAbility>[] = [{ action: 'read', subject: 'Section' }];

const renderCell = (of: Section, abilityRules = MANAGES) =>
  renderWithProviders(<ClassTeacherCell section={of} />, { abilityRules });
const cell = () => screen.getByTestId(ids.sectionClassTeacher('sec-a'));

describe('ClassTeacherCell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setClassTeacher.mockReset().mockResolvedValue({});
    Object.assign(optionsState, { options: [MEERA, ARJUN], loading: false, error: undefined });
  });

  it('should show only the name to a person who may not change the section', () => {
    renderCell(section(MEERA), READS);

    expect(cell()).toHaveTextContent('Meera Rao');
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('should say the person has left when the id has no name', () => {
    renderCell(section(null, 'mem-gone'), READS);

    expect(cell()).toHaveTextContent(copy.left);
  });

  it('should list staff by name on opening, and set the one chosen', async () => {
    renderCell(section(null));
    expect(cell()).toHaveTextContent(copy.none);
    expect(opened).not.toHaveBeenCalledWith(true);

    await userEvent.click(cell());
    expect(opened).toHaveBeenCalledWith(true);
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Arjun',
      'Meera Rao',
    ]);
    await userEvent.click(screen.getByTestId(ids.classTeacherOption('mem-meera')));

    expect(setClassTeacher).toHaveBeenCalledExactlyOnceWith('sec-a', 'mem-meera');
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Meera Rao is now the class teacher of Class 6-A.',
      ),
    );
  });

  it('should find a staff member by name', async () => {
    renderCell(section(null));
    await userEvent.click(cell());
    await userEvent.type(screen.getByTestId(ids.classTeacherSearchInput), 'meera');

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Meera Rao',
    ]);
  });

  it('should remove the class teacher', async () => {
    renderCell(section(MEERA));
    await userEvent.click(cell());
    await userEvent.click(screen.getByTestId(ids.classTeacherRemove));

    expect(setClassTeacher).toHaveBeenCalledExactlyOnceWith('sec-a', null);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Class 6-A has no class teacher now.'),
    );
  });

  it('should save nothing when the present class teacher is chosen again', async () => {
    renderCell(section(MEERA));
    await userEvent.click(cell());
    await userEvent.click(screen.getByTestId(ids.classTeacherOption('mem-meera')));

    expect(setClassTeacher).not.toHaveBeenCalled();
  });

  it('should offer no removal when there is no class teacher', async () => {
    renderCell(section(null));
    await userEvent.click(cell());

    expect(screen.queryByTestId(ids.classTeacherRemove)).toBeNull();
  });

  it('should show translated copy when the person is not staff any more', async () => {
    setClassTeacher.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw server text', extensions: { code: 'MEMBERSHIP_NOT_FOUND' } }],
      }),
    );
    renderCell(section(MEERA));
    await userEvent.click(cell());
    await userEvent.click(screen.getByTestId(ids.classTeacherOption('mem-arjun')));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(messages.errors.MEMBERSHIP_NOT_FOUND),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(cell()).toHaveTextContent('Meera Rao');
  });

  it('should offer a retry when the staff list does not load', async () => {
    Object.assign(optionsState, { options: [], error: new Error('network') });
    renderCell(section(null));
    await userEvent.click(cell());

    expect(screen.getByText(copy.loadFailed)).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(ids.classTeacherRetryBtn));
    expect(refetch).toHaveBeenCalledOnce();
  });
});
