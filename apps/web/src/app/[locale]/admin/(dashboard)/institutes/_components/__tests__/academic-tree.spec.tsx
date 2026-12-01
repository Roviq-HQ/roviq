import '@testing-library/jest-dom/vitest';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import en from '../../../../../../../../messages/en/adminInstitutes.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';
import { AcademicTreeTab, GET_ACADEMIC_TREE } from '../academic-tree';

const standard = (id: string, department: string) => ({
  __typename: 'AcademicTreeStandardNode',
  id,
  name: { en: id },
  department,
  sections: [],
  subjects: [],
});

describe('AcademicTreeTab', () => {
  it('should name the year, and show a department the institute typed itself as it is', async () => {
    renderWithProviders(<AcademicTreeTab instituteId="i1" />, {
      apolloMocks: [
        {
          request: { query: GET_ACADEMIC_TREE, variables: { instituteId: 'i1' } },
          result: {
            data: {
              adminGetInstituteAcademicTree: {
                __typename: 'AcademicTreeModel',
                instituteId: 'i1',
                academicYearId: 'y1',
                academicYearLabel: '2026-27',
                standards: [standard('s1', 'PRIMARY'), standard('s2', 'Science')],
              },
            },
          },
        },
      ],
    });

    expect(await screen.findByRole('heading', { name: 'Science' })).toBeInTheDocument();
    expect(screen.getByText('Academic year 2026-27')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: en.academic.departments.PRIMARY }),
    ).toBeInTheDocument();
  });
});
