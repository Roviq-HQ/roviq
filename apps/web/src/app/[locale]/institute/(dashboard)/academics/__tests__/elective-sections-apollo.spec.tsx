/**
 * The elective sheet on the real Apollo hooks: what a save sends after one that failed part way,
 * also when the links could not be read again.
 */
import '@testing-library/jest-dom/vitest';
import { ApolloLink } from '@apollo/client';
import { GenderRestriction, SubjectType } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { Observable } from 'rxjs';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import { ElectiveSections, ElectiveSectionsSheet } from '../elective-sections';
import type { Section, Subject } from '../use-academics';
import { useSectionSubjectLinks } from '../use-section-subjects';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { instituteAcademics: ids } = testIds;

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

const SECTIONS = [section('A', null), section('B', null)];

/** The server: it holds the links, records what it is sent, and fails what a test tells it to. */
function fakeServer(linked: string[]) {
  const sent: [operation: string, sectionId: string][] = [];
  const failing = new Set<string>();
  const link = new ApolloLink(
    (operation) =>
      new Observable((observer) => {
        const name = operation.operationName ?? '';
        if (name !== 'SectionSubjectLinks') sent.push([name, operation.variables.sectionId]);
        if (failing.has(name)) {
          observer.error(new Error('network down'));
          return;
        }
        if (name === 'SectionSubjectLinks') {
          observer.next({
            data: {
              sectionSubjectLinks: linked.map((sectionId) => ({
                __typename: 'SectionSubjectLinkModel',
                subjectId: PHYSICS.id,
                sectionId,
              })),
            },
          });
        } else {
          observer.next({
            data: {
              [name === 'AssignSubjectToSection'
                ? 'assignSubjectToSection'
                : 'removeSubjectFromSection']: { __typename: 'SubjectModel', id: PHYSICS.id },
            },
          });
        }
        observer.complete();
      }),
  );
  return { link, sent, failing };
}

function Host() {
  const links = useSectionSubjectLinks('std-11');
  const [subject, setSubject] = React.useState<Subject | null>(null);
  const shared = { sections: SECTIONS, links };
  return (
    <>
      <ElectiveSections subject={PHYSICS} {...shared} onChoose={setSubject} />
      <output data-testid="links-state">
        {links.links?.map((link) => link.sectionId).join()}
        {links.error && ', failed'}
      </output>
      {subject && (
        <ElectiveSectionsSheet subject={subject} {...shared} onClose={() => setSubject(null)} />
      )}
    </>
  );
}

const pressSave = () => userEvent.click(screen.getByTestId(ids.electiveSectionsSaveBtn));

describe('elective sheet on Apollo', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should still send a removal that failed, when the links could not be read again', async () => {
    const server = fakeServer(['A']);
    renderWithProviders(<Host />, { apolloLink: server.link });
    await userEvent.click(await screen.findByTestId(ids.electiveSectionsBtn(PHYSICS.id)));
    await userEvent.click(screen.getByTestId(ids.electiveSection('A')));
    await userEvent.click(screen.getByTestId(ids.electiveSection('B')));

    server.failing.add('RemoveSubjectFromSection').add('SectionSubjectLinks');
    await pressSave();

    expect(await screen.findByTestId(testIds.form.submitError)).toBeInTheDocument();
    expect(server.sent).toEqual([
      ['AssignSubjectToSection', 'B'],
      ['RemoveSubjectFromSection', 'A'],
    ]);
    // Apollo keeps the links it had beside the error: they are old, B is not among them.
    expect(screen.getByTestId('links-state')).toHaveTextContent('A, failed');
    expect(screen.getByTestId(ids.electiveSection('A'))).not.toBeChecked();
    expect(screen.getByTestId(ids.electiveSection('B'))).toBeChecked();

    server.failing.clear();
    server.sent.length = 0;
    await pressSave();

    await waitFor(() => expect(screen.queryByTestId(ids.electiveSectionsSheet)).toBeNull());
    expect(server.sent).toEqual([['RemoveSubjectFromSection', 'A']]);
    expect(toast.success).toHaveBeenCalledWith('Sections of Physics saved.');
  });
});
