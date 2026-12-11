import type { MockedResponse } from '@apollo/client/testing';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../../messages/en/adminInstitutes.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';
import { ResellerCombobox } from '../reseller-combobox';
import { AdminListResellersForDropdownDocument } from '../reseller-combobox.generated';

const SYSTEM_ID = '00000000-0000-7000-a000-0000000000f1';
const OTHER_ID = '00000000-0000-7000-a000-0000000000f2';
const copy = messagesEn.combobox;
// The trigger, by its label; the search box inside the open list is a combobox too.
const trigger = () => screen.getByRole('combobox', { name: copy.reseller });

const resellersMock: MockedResponse = {
  request: { query: AdminListResellersForDropdownDocument, variables: { search: null } },
  result: {
    data: {
      adminListResellers: {
        __typename: 'AdminResellerConnection',
        edges: [
          {
            __typename: 'AdminResellerEdge',
            node: {
              __typename: 'AdminResellerModel',
              id: SYSTEM_ID,
              name: 'Built-in Reseller',
              slug: 'built-in-reseller',
              isSystem: true,
            },
          },
          {
            __typename: 'AdminResellerEdge',
            node: {
              __typename: 'AdminResellerModel',
              id: OTHER_ID,
              name: 'Shiksha Partners',
              slug: 'shiksha-partners',
              isSystem: false,
            },
          },
        ],
      },
    },
  },
  maxUsageCount: Number.POSITIVE_INFINITY,
};

/** Holds the value the way a caller does, so a cleared value stays cleared unless the picker refills it. */
function Harness({
  initial,
  onChange,
  onDefault,
  preselectSystem,
}: {
  initial: string | null;
  onChange: (value: string | null) => void;
  onDefault?: (id: string) => void;
  preselectSystem?: boolean;
}) {
  const [value, setValue] = React.useState(initial);
  return (
    <ResellerCombobox
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
      onDefault={
        onDefault &&
        ((id) => {
          onDefault(id);
          setValue(id);
        })
      }
      preselectSystem={preselectSystem}
    />
  );
}

function renderPicker(props: React.ComponentProps<typeof Harness>) {
  return renderWithProviders(<Harness {...props} />, {
    messages: { adminInstitutes: messagesEn },
    apolloMocks: [resellersMock],
  });
}

describe('ResellerCombobox', () => {
  it('fills an empty value with the system reseller by default, through onDefault', async () => {
    const onChange = vi.fn();
    const onDefault = vi.fn();
    renderPicker({ initial: null, onChange, onDefault });

    await waitFor(() => expect(onDefault).toHaveBeenCalledWith(SYSTEM_ID));
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(trigger()).toHaveTextContent('Built-in Reseller'));
  });

  it('fills an empty value through onChange when there is no onDefault', async () => {
    const onChange = vi.fn();
    renderPicker({ initial: null, onChange });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(SYSTEM_ID));
  });

  it('leaves an empty value empty when preselectSystem is false', async () => {
    const onChange = vi.fn();
    const onDefault = vi.fn();
    renderPicker({ initial: null, onChange, onDefault, preselectSystem: false });

    await userEvent.click(trigger());
    // The options are on screen, so the resellers have loaded and the effect has run.
    expect(await screen.findByRole('option', { name: /Built-in Reseller/ })).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(onDefault).not.toHaveBeenCalled();
    expect(trigger()).toHaveTextContent(copy.resellerPlaceholder);
    expect(screen.getByTestId(testIds.adminInstitutes.resellerComboboxTrigger)).toBe(trigger());
  });

  it('clears a chosen reseller and keeps it cleared when preselectSystem is false', async () => {
    const onChange = vi.fn();
    renderPicker({ initial: OTHER_ID, onChange, preselectSystem: false });

    await waitFor(() => expect(trigger()).toHaveTextContent('Shiksha Partners'));
    await userEvent.click(trigger());
    await userEvent.click(await screen.findByRole('option', { name: copy.none }));

    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith(null);
    await waitFor(() => expect(trigger()).toHaveTextContent(copy.resellerPlaceholder));
    expect(onChange).toHaveBeenCalledOnce();
  });
});
