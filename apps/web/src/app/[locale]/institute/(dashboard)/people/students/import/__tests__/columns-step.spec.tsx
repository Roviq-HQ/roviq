import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../../../../../../__test-utils__/render-with-providers';
import { ColumnsStep } from '../import-wizard';
import { mappingProblems, suggestMapping } from '../student-import-csv';

const CANNOT_LEAVE_OUT = 'Required. It can be changed to another field but not left out.';

function Step({ headers }: { headers: string[] }) {
  const [mapping, setMapping] = useState(suggestMapping(headers));
  return (
    <ColumnsStep
      headers={headers}
      mapping={mapping}
      onChange={setMapping}
      problems={mappingProblems(mapping)}
    />
  );
}

describe('ColumnsStep', () => {
  it('should name the required fields that no column fills', () => {
    renderWithProviders(<Step headers={['First Name', 'DOB', 'Sex']} />);

    expect(screen.getByTestId(testIds.instituteStudentImport.mappingError)).toHaveTextContent(
      'The import needs these fields. Match a column of your file to: Date of birth (DD/MM/YYYY), Gender (male, female, other).',
    );
  });

  it('should say "cannot be left out" on required columns only', () => {
    renderWithProviders(
      <Step headers={['First Name', 'Date of Birth', 'Gender', 'Phone', 'Email', 'Notes']} />,
    );

    expect(screen.getAllByText(CANNOT_LEAVE_OUT)).toHaveLength(3);
    expect(
      screen.queryByTestId(testIds.instituteStudentImport.mappingError),
    ).not.toBeInTheDocument();
  });

  it('should offer to leave out an optional column the import matched by name', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Step headers={['First Name', 'Date of Birth', 'Gender', 'Phone']} />);

    await user.click(screen.getByRole('combobox', { name: 'Imports as: Phone' }));
    await user.click(screen.getByRole('option', { name: 'Do not import' }));

    expect(screen.getByRole('combobox', { name: 'Imports as: Phone' })).toHaveTextContent(
      'Do not import',
    );
  });
});
