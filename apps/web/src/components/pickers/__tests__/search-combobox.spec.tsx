import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import common from '../../../../messages/en/common.json';
import { renderWithProviders } from '../../../__test-utils__/render-with-providers';
import { SearchCombobox } from '../search-combobox';

const ids = testIds.searchCombobox;
const OPTIONS = [
  { value: 'HARYANA', label: 'Haryana' },
  { value: 'KERALA', label: 'Kerala' },
];

function setup(props: Partial<React.ComponentProps<typeof SearchCombobox>> = {}) {
  const onChange = vi.fn();
  renderWithProviders(
    <SearchCombobox
      value={null}
      onChange={onChange}
      options={OPTIONS}
      label="State"
      emptyLabel="All states"
      {...props}
    />,
  );
  return onChange;
}

describe('SearchCombobox', () => {
  it('filters its options and gives the chosen value', async () => {
    const onChange = setup();
    await userEvent.click(screen.getByRole('combobox', { name: 'State' }));
    await userEvent.type(screen.getByTestId(ids.input), 'ker');

    expect(screen.queryByTestId(ids.option('HARYANA'))).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId(ids.option('KERALA')));

    expect(onChange).toHaveBeenCalledWith('KERALA');
  });

  it('names the chosen value and clears it', async () => {
    const onChange = setup({ value: 'HARYANA' });
    await userEvent.click(screen.getByRole('combobox', { name: 'State: Haryana' }));
    await userEvent.click(screen.getByRole('option', { name: 'All states' }));

    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('shows the given name of a value that is not among its options', () => {
    setup({ value: 'g9', selectedLabel: 'Sunrise Trust' });

    expect(screen.getByRole('combobox', { name: 'State: Sunrise Trust' })).toBeInTheDocument();
  });

  it('leaves the search to the server, and says why there is nothing', async () => {
    const onSearch = vi.fn();
    setup({
      options: [],
      search: { value: 'x', onChange: onSearch },
      message: 'The groups could not be loaded',
    });
    await userEvent.click(screen.getByRole('combobox', { name: 'State' }));
    await userEvent.type(screen.getByTestId(ids.input), 'y');

    expect(onSearch).toHaveBeenCalledWith('xy');
    expect(screen.getByText('The groups could not be loaded')).toBeInTheDocument();
    expect(screen.queryByText(common.noResults)).not.toBeInTheDocument();
  });

  it('says that the options load', async () => {
    setup({ options: [], isLoading: true });
    await userEvent.click(screen.getByRole('combobox', { name: 'State' }));

    expect(screen.getByText(common.loading)).toBeInTheDocument();
  });
});
