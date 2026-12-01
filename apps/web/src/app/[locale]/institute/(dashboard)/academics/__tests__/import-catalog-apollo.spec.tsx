/** The import dialog on the real Apollo hooks: the class's subjects are read again after an import. */
import '@testing-library/jest-dom/vitest';
import { ApolloLink } from '@apollo/client';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Observable } from 'rxjs';
import { expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import { ImportCatalogButton } from '../import-catalog';
import { useSubjectsByStandard } from '../use-academics';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { instituteAcademics: ids } = testIds;

const ANSWERS: Record<string, object> = {
  SubjectsByStandard: { subjectsByStandard: [] },
  SubjectCatalog: {
    subjectCatalog: {
      __typename: 'SubjectCatalogModel',
      boards: ['CBSE'],
      catalogBoards: ['CBSE'],
      subjects: [
        {
          __typename: 'CatalogSubjectModel',
          key: 'CBSE:Physics',
          board: 'CBSE',
          name: 'Physics',
          boardCode: '042',
          type: 'ACADEMIC',
          isMandatory: false,
          theoryMarks: 70,
          practicalMarks: 30,
          internalMarks: 0,
          status: 'NEW',
          existing: null,
        },
      ],
    },
  },
  ImportCatalogSubjects: {
    importCatalogSubjects: {
      __typename: 'CatalogImportModel',
      created: [{ __typename: 'SubjectModel', id: 'sub-1' }],
      linked: [],
      alreadyInClass: 0,
    },
  },
};

function Host() {
  useSubjectsByStandard('std-11');
  return <ImportCatalogButton standardId="std-11" />;
}

it("reads the class's subjects again after an import", async () => {
  const sent: string[] = [];
  const link = new ApolloLink(
    (operation) =>
      new Observable((observer) => {
        const name = operation.operationName ?? '';
        sent.push(name);
        observer.next({ data: ANSWERS[name] });
        observer.complete();
      }),
  );
  renderWithProviders(<Host />, { apolloLink: link });
  await userEvent.click(screen.getByTestId(ids.subjectImportBtn));
  await userEvent.click(await screen.findByTestId(ids.catalogCheckbox('CBSE:Physics')));
  await userEvent.click(screen.getByTestId(ids.catalogSubmitBtn));

  await waitFor(() =>
    expect(sent).toEqual([
      'SubjectsByStandard',
      'SubjectCatalog',
      'ImportCatalogSubjects',
      'SubjectsByStandard',
    ]),
  );
});
