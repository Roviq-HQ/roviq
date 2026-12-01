import '@testing-library/jest-dom/vitest';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import type { RawRuleOf } from '@casl/ability';
import { type AppAbility, GenderRestriction, SubjectType } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import errors from '../../../../../../../messages/en/error.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import type { Section, Subject } from '../use-academics';
import type { SectionSubjectLink } from '../use-section-subjects';

const { instituteAcademics: ids } = testIds;

const save = vi.fn();
vi.mock('../use-section-subjects', () => ({ useSaveSubjectSections: () => save }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ElectiveSections, ElectiveSectionsSheet } from '../elective-sections';

/** What the page does: the button is in a table cell, the sheet beside the table. */
function Host({ links }: { links: Parameters<typeof ElectiveSections>[0]['links'] }) {
  const [subject, setSubject] = React.useState<Subject | null>(null);
  const shared = { sections: SECTIONS, links };
  return (
    <>
      <ElectiveSections subject={PHYSICS} {...shared} onChoose={setSubject} />
      {subject && (
        <ElectiveSectionsSheet subject={subject} {...shared} onClose={() => setSubject(null)} />
      )}
    </>
  );
}

const PHYSICS: Subject = {
  __typename: 'SubjectModel',
  id: 'sub-physics',
  name: 'Physics',
  shortName: null,
  boardCode: '042',
  type: SubjectType.ACADEMIC,
  isMandatory: false,
  hasPractical: true,
  theoryMarks: 70,
  practicalMarks: 30,
  internalMarks: 0,
  isElective: true,
  electiveGroup: 'Science',
  createdAt: '2026-04-01T00:00:00Z',
  updatedAt: '2026-04-01T00:00:00Z',
};

function section(id: string, stream: string | null): Section {
  return {
    __typename: 'SectionModel',
    id,
    name: { en: id },
    displayLabel: `11-${id}`,
    displayOrder: 1,
    standardId: 'std-11',
    academicYearId: 'year-2026',
    batchStatus: null,
    capacity: 40,
    classTeacherId: null,
    classTeacher: null,
    currentStrength: 12,
    endTime: null,
    startTime: null,
    genderRestriction: GenderRestriction.CO_ED,
    mediumOfInstruction: null,
    room: null,
    shift: null,
    stream: stream ? { __typename: 'StreamObject', name: stream, code: stream } : null,
    createdAt: '2026-04-01T00:00:00Z',
    updatedAt: '2026-04-01T00:00:00Z',
  };
}

const SECTIONS = [
  section('A', 'Science PCM'),
  section('B', 'Science PCM'),
  section('C', 'Arts'),
  section('D', null),
];
const link = (sectionId: string, subjectId = PHYSICS.id): SectionSubjectLink => ({
  subjectId,
  sectionId,
});

const MANAGES: RawRuleOf<AppAbility>[] = [{ action: 'update', subject: 'Subject' }];
const READS: RawRuleOf<AppAbility>[] = [{ action: 'read', subject: 'Subject' }];
const refetch = vi.fn();

function renderCell({
  links,
  abilityRules = MANAGES,
  error,
}: {
  links?: SectionSubjectLink[];
  abilityRules?: RawRuleOf<AppAbility>[];
  error?: Error;
}) {
  return renderWithProviders(<Host links={{ links, loading: false, error, refetch }} />, {
    abilityRules,
  });
}

async function openSheet(links: SectionSubjectLink[]) {
  renderCell({ links });
  await userEvent.click(screen.getByTestId(ids.electiveSectionsBtn(PHYSICS.id)));
  return screen.findByTestId(ids.electiveSectionsSheet);
}
const box = (id: string) => screen.getByTestId(ids.electiveSection(id));
const pressSave = () => userEvent.click(screen.getByTestId(ids.electiveSectionsSaveBtn));

describe('ElectiveSections', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    save.mockReset().mockResolvedValue(undefined);
  });

  it('should show the count and no button to a person who may not change subjects', () => {
    renderCell({ links: [link('A'), link('C'), link('B', 'another')], abilityRules: READS });

    expect(screen.getByTestId(ids.electiveSectionCount(PHYSICS.id))).toHaveTextContent(
      '2 of 4 sections',
    );
    expect(screen.queryByTestId(ids.electiveSectionsBtn(PHYSICS.id))).toBeNull();
  });

  it('should offer a retry, not the sheet, when the links do not load', async () => {
    renderCell({ error: new Error('network') });

    expect(screen.queryByTestId(ids.electiveSectionsBtn(PHYSICS.id))).toBeNull();
    await userEvent.click(screen.getByTestId(ids.electiveSectionsRetryBtn(PHYSICS.id)));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it('should group the sections by stream, ticked where the subject is taught', async () => {
    const sheet = await openSheet([link('A')]);

    const groups = within(sheet).getAllByRole('group');
    expect(
      groups.map((group) => [
        group.querySelector('legend')?.textContent,
        within(group)
          .getAllByRole('checkbox')
          .map((checkbox) => checkbox.getAttribute('aria-checked')),
      ]),
    ).toEqual([
      ['Science PCM', ['true', 'false']],
      ['Arts', ['false']],
      ['No stream', ['false']],
    ]);
  });

  it('should save only the differences and close', async () => {
    await openSheet([link('A'), link('C')]);
    await userEvent.click(box('C'));
    await userEvent.click(box('D'));
    await pressSave();

    await waitFor(() =>
      expect(save).toHaveBeenCalledExactlyOnceWith(
        PHYSICS.id,
        { added: ['D'], removed: ['C'] },
        expect.any(Function),
      ),
    );
    expect(toast.success).toHaveBeenCalledWith('Sections of Physics saved.');
    await waitFor(() => expect(screen.queryByTestId(ids.electiveSectionsSheet)).toBeNull());
  });

  it('should let nothing be chosen or saved while the links are not loaded, then start from them', async () => {
    const sheet = (links?: SectionSubjectLink[]) => (
      <ElectiveSectionsSheet
        subject={PHYSICS}
        sections={SECTIONS}
        links={{ links, loading: !links, error: undefined, refetch }}
        onClose={vi.fn()}
      />
    );
    const { rerender } = renderWithProviders(sheet());
    expect(screen.getByTestId(ids.electiveSectionsSaveBtn)).toBeDisabled();
    expect(box('A')).toBeDisabled();

    rerender(sheet([link('A')]));
    expect(screen.getByTestId(ids.electiveSectionsSaveBtn)).toBeEnabled();
    expect(box('A')).toBeChecked();
    await pressSave();
    expect(save).not.toHaveBeenCalled();
  });

  it('should select and clear a whole stream', async () => {
    await openSheet([link('A')]);
    await userEvent.click(screen.getByTestId(ids.electiveSectionsToggleGroup('Science PCM')));
    expect(box('B')).toBeChecked();
    await userEvent.click(screen.getByTestId(ids.electiveSectionsToggleGroup('Science PCM')));
    expect(box('A')).not.toBeChecked();
    await pressSave();

    await waitFor(() =>
      expect(save).toHaveBeenCalledExactlyOnceWith(
        PHYSICS.id,
        { added: [], removed: ['A'] },
        expect.any(Function),
      ),
    );
  });

  it('should send nothing when nothing changed', async () => {
    await openSheet([link('A')]);
    await pressSave();

    await waitFor(() => expect(screen.queryByTestId(ids.electiveSectionsSheet)).toBeNull());
    expect(save).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('should keep the choices and show translated copy in the form when a save fails', async () => {
    save.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw server text', extensions: { code: 'SECTION_NOT_FOUND' } }],
      }),
    );
    const sheet = await openSheet([]);
    await userEvent.click(box('C'));
    await pressSave();

    expect(await within(sheet).findByText(errors.SECTION_NOT_FOUND)).toBeInTheDocument();
    expect(box('C')).toBeChecked();
    expect(within(sheet).queryByText('raw server text')).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
