import '@testing-library/jest-dom/vitest';
import { screen, waitFor } from '@testing-library/react';
import { GraphQLError } from 'graphql';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import { ResellerGroupCombobox } from '../_components/reseller-group-combobox';
import { RESELLER_GROUP_NAME, RESELLER_GROUP_OPTIONS } from '../use-reseller-groups';

const ID = '01a20000-0000-7000-8000-000000000009';

const options = {
  request: {
    query: RESELLER_GROUP_OPTIONS,
    variables: { filter: { first: 50, search: null, ownedOnly: null } },
  },
  result: {
    data: {
      resellerListInstituteGroups: { __typename: 'InstituteGroupConnection', edges: [] },
    },
  },
  maxUsageCount: Number.POSITIVE_INFINITY,
};

function setup(answer: Record<string, unknown>) {
  const onGone = vi.fn();
  renderWithProviders(
    <ResellerGroupCombobox
      value={ID}
      onChange={vi.fn()}
      onGone={onGone}
      label="Group"
      emptyLabel="All groups"
    />,
    {
      apolloMocks: [
        options,
        { request: { query: RESELLER_GROUP_NAME, variables: { id: ID } }, ...answer },
      ],
    },
  );
  return onGone;
}

const refused = (code: string) => ({
  result: { errors: [new GraphQLError('raw', { extensions: { code } })] },
});

describe('ResellerGroupCombobox with a chosen group that is not among its options', () => {
  it('names it', async () => {
    const onGone = setup({
      result: {
        data: {
          resellerGetInstituteGroup: {
            __typename: 'InstituteGroupModel',
            id: ID,
            name: 'Far Trust',
          },
        },
      },
    });

    expect(await screen.findByRole('combobox', { name: 'Group: Far Trust' })).toBeInTheDocument();
    expect(onGone).not.toHaveBeenCalled();
  });

  it('reports a group that is not there any more', async () => {
    const onGone = setup(refused('INSTITUTE_GROUP_NOT_FOUND'));

    await waitFor(() => expect(onGone).toHaveBeenCalledTimes(1));
  });

  it('keeps the choice when the name could not be read', async () => {
    const answered = vi.fn(() => refused('INTERNAL_ERROR').result);
    const onGone = setup({ result: answered });

    await waitFor(() => expect(answered).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onGone).not.toHaveBeenCalled();
  });
});
