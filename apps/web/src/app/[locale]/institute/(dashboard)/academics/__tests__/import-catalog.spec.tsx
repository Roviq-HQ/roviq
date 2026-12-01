import '@testing-library/jest-dom/vitest';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { NetworkFetchError } from '@roviq/graphql';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import academics from '../../../../../../../messages/en/academics.json';
import errors from '../../../../../../../messages/en/error.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import type { CatalogSubject, SubjectCatalog } from '../use-subject-catalog';

const { instituteAcademics: ids } = testIds;
const copy = academics.catalog;

const catalogState = vi.fn();
const importSubjects = vi.fn();
vi.mock('../use-subject-catalog', () => ({
  useSubjectCatalog: () => catalogState(),
  useImportCatalogSubjects: () => [importSubjects],
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ImportCatalogButton } from '../import-catalog';

function subject(name: string, extra: Partial<CatalogSubject> = {}): CatalogSubject {
  return {
    __typename: 'CatalogSubjectModel',
    key: `CBSE:${name}`,
    board: 'CBSE',
    name,
    boardCode: null,
    type: 'ACADEMIC',
    isMandatory: false,
    theoryMarks: 80,
    practicalMarks: 0,
    internalMarks: 20,
    status: 'NEW',
    existing: null,
    ...extra,
  };
}

type Existing = NonNullable<CatalogSubject['existing']>;
function existing(name: string, extra: Partial<Existing> = {}): Existing {
  return {
    __typename: 'CatalogExistingSubjectModel',
    name,
    type: 'ACADEMIC',
    isMandatory: false,
    theoryMarks: 80,
    practicalMarks: null,
    internalMarks: 20,
    ...extra,
  };
}

function catalog(extra: Partial<SubjectCatalog> = {}): SubjectCatalog {
  return {
    __typename: 'SubjectCatalogModel',
    boards: ['CBSE'],
    catalogBoards: ['CBSE'],
    subjects: [
      subject('Physics', { boardCode: '042' }),
      subject('Chemistry', {
        status: 'IN_INSTITUTE',
        existing: existing('Rasayan', { type: 'SKILL', isMandatory: true, theoryMarks: 70 }),
      }),
      subject('Biology', { status: 'IN_CLASS', existing: existing('Biology') }),
    ],
    ...extra,
  };
}

async function open(state: object = { catalog: catalog() }) {
  catalogState.mockReturnValue({ loading: false, refetch: vi.fn(), ...state });
  renderWithProviders(<ImportCatalogButton standardId="std-11" />);
  await userEvent.click(screen.getByTestId(ids.subjectImportBtn));
}
const box = (name: string) => screen.getByTestId(ids.catalogCheckbox(`CBSE:${name}`));

describe('ImportCatalogButton (ROV-193)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    importSubjects.mockResolvedValue({
      data: {
        importCatalogSubjects: { created: [{ id: '1' }], linked: [{ id: '2' }], alreadyInClass: 0 },
      },
    });
  });

  it('says what each subject stands for, and lets one the class has not be chosen', async () => {
    await open();
    expect(screen.getByTestId(ids.catalogRow('CBSE:Physics'))).toHaveTextContent('80/0/20');
    expect(screen.getByTestId(ids.catalogRow('CBSE:Chemistry'))).toHaveTextContent('“Rasayan”');
    expect(box('Biology')).toBeChecked();
    expect(box('Biology')).toBeDisabled();
    expect(screen.getByTestId(ids.catalogCount)).toHaveTextContent('0 of 2 selected');
    expect(screen.queryByTestId(ids.catalogSearch)).not.toBeInTheDocument();
  });

  it("shows the institute's own values, and the catalog's where they differ", async () => {
    await open();
    const row = screen.getByTestId(ids.catalogRow('CBSE:Chemistry'));
    expect(row).toHaveTextContent(academics.subjectTypes.SKILL);
    expect(row).toHaveTextContent(academics.isMandatory);
    expect(row).toHaveTextContent('70/0/20');
    expect(screen.getByTestId(ids.catalogDiffers('CBSE:Chemistry'))).toHaveTextContent(
      'Different in the board catalog: there it is Academic, not mandatory, marks 80/0/20.',
    );
    expect(screen.queryByTestId(ids.catalogDiffers('CBSE:Biology'))).not.toBeInTheDocument();
    expect(screen.queryByTestId(ids.catalogDiffers('CBSE:Physics'))).not.toBeInTheDocument();
  });

  it('describes each checkbox by its own row, with ids a selector can use', async () => {
    await open();
    expect(box('Chemistry')).toHaveAccessibleDescription(/Rasayan/);
    expect(box('Physics')).toHaveAccessibleDescription(
      'Marks (theory/practical/internal): 80/0/20',
    );
    expect(box('Physics').id).toMatch(/^[\w-]+$/);
  });

  it('counts in the message what the server added, not what was chosen', async () => {
    importSubjects.mockResolvedValue({
      data: { importCatalogSubjects: { created: [], linked: [{ id: '1' }], alreadyInClass: 1 } },
    });
    await open();
    await userEvent.click(screen.getByTestId(ids.catalogSelectAll));
    await userEvent.click(screen.getByTestId(ids.catalogSubmitBtn));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('1 subject added to this class'),
    );
  });

  it('selects all that can be chosen, and sends them', async () => {
    await open();
    await userEvent.click(screen.getByTestId(ids.catalogSelectAll));
    expect(screen.getByTestId(ids.catalogCount)).toHaveTextContent('2 of 2 selected');
    expect(screen.getByTestId(ids.catalogSubmitBtn)).toHaveTextContent('Add 2 subjects');
    await userEvent.click(screen.getByTestId(ids.catalogSubmitBtn));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('2 subjects added to this class'),
    );
    expect(importSubjects).toHaveBeenCalledWith({
      variables: { input: { standardId: 'std-11', keys: ['CBSE:Physics', 'CBSE:Chemistry'] } },
    });
    expect(screen.queryByTestId(ids.catalogDialog)).not.toBeInTheDocument();
  });

  it('clears all, and asks for at least one', async () => {
    await open();
    await userEvent.click(screen.getByTestId(ids.catalogSelectAll));
    await userEvent.click(screen.getByTestId(ids.catalogSelectAll));
    await userEvent.click(screen.getByTestId(ids.catalogSubmitBtn));

    expect(await screen.findByTestId(ids.catalogRequired)).toHaveTextContent(copy.required);
    expect(importSubjects).not.toHaveBeenCalled();
  });

  it('keeps the choices and shows a refusal in the form', async () => {
    importSubjects.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message: 'raw text', extensions: { code: 'CATALOG_SUBJECT_NOT_FOUND' } }],
      }),
    );
    await open();
    await userEvent.click(box('Physics'));
    await userEvent.click(screen.getByTestId(ids.catalogSubmitBtn));

    expect(await screen.findByText(errors.CATALOG_SUBJECT_NOT_FOUND)).toBeInTheDocument();
    expect(screen.queryByText('raw text')).not.toBeInTheDocument();
    expect(box('Physics')).toBeChecked();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('searches a long list, and selects only what is shown', async () => {
    const many = Array.from({ length: 12 }, (_, n) => subject(`Subject ${n}`));
    await open({
      catalog: catalog({ subjects: [...many, subject('Physics', { boardCode: '042' })] }),
    });
    await userEvent.type(screen.getByTestId(ids.catalogSearch), '042');
    expect(box('Physics')).toBeInTheDocument();
    expect(screen.queryByTestId(ids.catalogRow('CBSE:Subject 1'))).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId(ids.catalogSelectAll));
    expect(screen.getByTestId(ids.catalogCount)).toHaveTextContent('1 of 13 selected');

    await userEvent.type(screen.getByTestId(ids.catalogSearch), 'x');
    expect(screen.getByText(copy.noMatch)).toBeInTheDocument();
  });

  it.each([
    ['no board', { boards: [], catalogBoards: [] }, copy.noBoard.title],
    [
      'a board without a catalog',
      { boards: ['ICSE' as const], catalogBoards: [] },
      'No catalog for ICSE',
    ],
    ['a class without a catalog', {}, copy.noClass.title],
  ])('says why the list is empty with %s', async (_what, extra, title) => {
    await open({ catalog: catalog({ subjects: [], ...extra }) });
    expect(screen.getByTestId(ids.catalogEmpty)).toHaveTextContent(title);
    expect(screen.queryByTestId(ids.catalogSubmitBtn)).not.toBeInTheDocument();
  });

  it('adds nothing more when the class has every subject', async () => {
    const all = catalog().subjects.map((entry) => ({ ...entry, status: 'IN_CLASS' as const }));
    await open({ catalog: catalog({ subjects: all }) });
    expect(screen.getByTestId(ids.catalogSubmitBtn)).toBeDisabled();
  });

  it('shows the loading state, and a load error with a retry', async () => {
    await open({ catalog: undefined, loading: true });
    expect(screen.getByTestId(ids.catalogLoading)).toBeInTheDocument();
  });

  it('loads again after a failed load', async () => {
    const refetch = vi.fn();
    await open({ catalog: undefined, error: new NetworkFetchError(new TypeError('x')), refetch });
    expect(screen.getByTestId(ids.catalogLoadError)).toHaveTextContent(
      `${copy.loadFailed} ${errors.network}`,
    );
    await userEvent.click(screen.getByTestId(ids.catalogRetryBtn));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('gives the reason of a refused load, not the connection', async () => {
    const error = new CombinedGraphQLErrors({
      errors: [{ message: 'raw text', extensions: { code: 'STANDARD_NOT_FOUND' } }],
    });
    await open({ catalog: undefined, error });
    expect(screen.getByTestId(ids.catalogLoadError)).toHaveTextContent(errors.STANDARD_NOT_FOUND);
    expect(screen.queryByText(new RegExp(errors.network))).not.toBeInTheDocument();
  });
});
