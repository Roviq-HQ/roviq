import '@testing-library/jest-dom/vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { controlledLink } from '@web/__test-utils__/controlled-link';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { describe, expect, it } from 'vitest';
import { LiveInstitutes, useLiveRefresh } from '../_components/live-institutes';
import { useResellerInstitutes } from '../use-reseller-institutes';

const LIST = 'ResellerInstitutes';

const node = (id: string, status = 'PENDING') => ({
  __typename: 'InstituteModel' as const,
  id,
  name: { en: `Institute ${id}` },
  code: id,
  type: 'SCHOOL',
  status,
  setupStatus: 'PENDING',
  groupId: null,
  group: null,
  createdAt: '2026-01-01T00:00:00.000Z',
});

const page = (ids: string[], hasNextPage = false, status?: string) => ({
  resellerListInstitutes: {
    __typename: 'InstituteConnection' as const,
    edges: ids.map((id) => ({
      __typename: 'InstituteEdge' as const,
      cursor: id,
      node: node(id, status),
    })),
    totalCount: ids.length,
    pageInfo: { __typename: 'PageInfo' as const, hasNextPage, endCursor: ids.at(-1) ?? null },
  },
});

function Rows() {
  const { institutes, refresh } = useResellerInstitutes({ status: 'PENDING' });
  useLiveRefresh(() => void refresh());
  return (
    <ul>
      {institutes.map((i) => (
        <li key={i.id}>{`${i.id} ${i.status}`}</li>
      ))}
    </ul>
  );
}

async function open(abilityRules?: Parameters<typeof renderWithProviders>[1]) {
  const server = controlledLink();
  renderWithProviders(
    <LiveInstitutes>
      <Rows />
    </LiveInstitutes>,
    { apolloLink: server.link, ...abilityRules },
  );
  await waitFor(() => expect(server.count(LIST)).toBe(1));
  return server;
}

const texts = () => screen.queryAllByRole('listitem').map((li) => li.textContent);

describe('live institutes of a reseller (ROV-190)', () => {
  it('reads the list again when an institute is added', async () => {
    const server = await open();
    act(() => server.answer(LIST, 0, page(['a'])));
    await waitFor(() => expect(texts()).toEqual(['a PENDING']));

    act(() =>
      server.deliver('ResellerInstituteCreated', {
        resellerInstituteCreated: { __typename: 'InstituteModel', id: 'b' },
      }),
    );
    await waitFor(() => expect(server.count(LIST)).toBe(2));
    act(() => server.answer(LIST, 1, page(['a', 'b'])));

    await waitFor(() => expect(texts()).toEqual(['a PENDING', 'b PENDING']));
  });

  it('shows a new status at once, before the list is read again', async () => {
    const server = await open();
    act(() => server.answer(LIST, 0, page(['a', 'b'])));
    await waitFor(() => expect(texts()).toHaveLength(2));

    act(() =>
      server.deliver('ResellerInstituteStatusChanged', {
        resellerInstituteStatusChanged: {
          __typename: 'InstituteModel',
          id: 'b',
          status: 'REJECTED',
        },
      }),
    );

    await waitFor(() => expect(texts()).toEqual(['a PENDING', 'b REJECTED']));
    expect(server.count(LIST)).toBe(2);
  });

  it('does not take the answer of a request that was sent before the event', async () => {
    const server = await open();
    act(() =>
      server.deliver('ResellerInstituteCreated', {
        resellerInstituteCreated: { __typename: 'InstituteModel', id: 'a' },
      }),
    );

    await waitFor(() => expect(server.count(LIST)).toBe(2));
  });

  it('asks for nothing live without the right to read institutes', async () => {
    const server = await open({ abilityRules: [{ action: 'read', subject: 'Reseller' }] });

    expect(server.count('ResellerInstituteCreated')).toBe(0);
    expect(server.count('ResellerInstituteStatusChanged')).toBe(0);
  });
});
