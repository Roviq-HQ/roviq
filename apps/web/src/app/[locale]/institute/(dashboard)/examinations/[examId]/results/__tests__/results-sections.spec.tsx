/** ROV-409: a subject teacher is offered the results only of the sections they teach. */
import '@testing-library/jest-dom/vitest';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import type { RawRuleOf } from '@casl/ability';
import type { AppAbility } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import examinationsEn from '../../../../../../../../../messages/en/examinations.json';
import { renderWithProviders } from '../../../../../../../../__test-utils__/render-with-providers';

const { instituteExaminations: ex } = testIds;

// next-intl 4.x calls `getRedirectFn(redirect)` at module init, so `redirect` & co. must exist.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ locale: 'en', examId: 'exam-1' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/institute/examinations/exam-1/results',
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  notFound: vi.fn(),
  RedirectType: { push: 'push', replace: 'replace' },
}));

const resultsState: { results: unknown[]; loading: boolean; error: unknown } = {
  results: [],
  loading: false,
  error: undefined,
};
vi.mock('../../../use-examinations', () => ({
  useExam: () => ({
    exam: { id: 'exam-1', name: { en: 'Unit test 1' }, academicYearId: 'ay-1' },
    loading: false,
  }),
  useExamResults: () => ({ ...resultsState, refetch: vi.fn() }),
}));

vi.mock('../../../../academics/use-academics', () => ({
  useStandards: () => ({ standards: [{ id: 'std-5', name: { en: 'Class 5' } }] }),
  useSections: (standardId: string | null) => ({
    sections: standardId
      ? [
          { id: 'sec-a', name: { en: 'A' }, displayLabel: 'Class 5-A' },
          { id: 'sec-b', name: { en: 'B' }, displayLabel: 'Class 5-B' },
        ]
      : [],
  }),
}));

// Radix Select uses pointer-capture APIs happy-dom doesn't ship.
if (typeof Element.prototype.hasPointerCapture === 'undefined') {
  Element.prototype.hasPointerCapture = () => false;
}
if (typeof Element.prototype.setPointerCapture === 'undefined') {
  Element.prototype.setPointerCapture = () => {};
}
if (typeof Element.prototype.releasePointerCapture === 'undefined') {
  Element.prototype.releasePointerCapture = () => {};
}
if (typeof Element.prototype.scrollIntoView === 'undefined') {
  Element.prototype.scrollIntoView = () => {};
}

import ExamResultsPage from '../page';

const SUBJECT_TEACHER: RawRuleOf<AppAbility>[] = [
  { action: 'read', subject: 'Exam' },
  { action: 'read_marks', subject: 'Exam', conditions: { sectionId: { $in: ['sec-a'] } } },
];

const press = (element: HTMLElement) => {
  fireEvent.pointerDown(element, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.pointerUp(element, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(element);
};

/** Picks the standard and opens the section list; returns the names offered. */
async function sectionsOffered(): Promise<string[]> {
  press(screen.getByTestId(`${ex.resultsSectionSelect}-standard`));
  press(await screen.findByRole('option', { name: 'Class 5' }));
  press(screen.getByTestId(ex.resultsSectionSelect));
  await screen.findAllByRole('option');
  return screen.getAllByRole('option').map((option) => option.textContent ?? '');
}

describe('ExamResultsPage sections (ROV-409)', () => {
  beforeEach(() => {
    Object.assign(resultsState, { results: [], loading: false, error: undefined });
  });

  it('offers a subject teacher only the sections they teach', async () => {
    renderWithProviders(<ExamResultsPage />, { abilityRules: SUBJECT_TEACHER });

    expect(await sectionsOffered()).toEqual(['Class 5-A']);
  });

  it('offers a role that runs exams every section', async () => {
    renderWithProviders(<ExamResultsPage />, {
      abilityRules: [{ action: 'manage', subject: 'Exam' }],
    });

    expect(await sectionsOffered()).toEqual(['Class 5-A', 'Class 5-B']);
  });

  it('shows a role that may not read marks that it may not see results', () => {
    renderWithProviders(<ExamResultsPage />, {
      abilityRules: [{ action: 'read', subject: 'Exam' }],
    });

    expect(screen.getByTestId(ex.resultsAccessDenied)).toHaveTextContent(
      examinationsEn.results.accessDenied,
    );
    expect(screen.queryByTestId(ex.resultsPage)).toBeNull();
  });

  it('shows the copy for a refused section, never the server text', async () => {
    resultsState.error = new CombinedGraphQLErrors({
      errors: [{ message: 'raw server text', extensions: { code: 'FORBIDDEN' } }],
    });
    renderWithProviders(<ExamResultsPage />, { abilityRules: SUBJECT_TEACHER });

    await sectionsOffered();
    press(screen.getByRole('option', { name: 'Class 5-A' }));

    const shown = await screen.findByTestId(ex.resultsError);
    expect(shown).toHaveTextContent(examinationsEn.results.loadFailedTitle);
    expect(shown).toHaveTextContent(examinationsEn.results.errors.FORBIDDEN);
    expect(shown).not.toHaveTextContent('raw server text');
  });
});
