import '@testing-library/jest-dom/vitest';
import { createApolloCache } from '@roviq/graphql';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { controlledLink } from '@web/__test-utils__/controlled-link';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { describe, expect, it } from 'vitest';
import { LiveInstitutes, useLiveRefresh } from '../_components/live-institutes';
import { useResellerGroupPages } from '../use-reseller-groups';
import { useResellerInstituteGroups, useResellerInstitutes } from '../use-reseller-institutes';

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
  useLiveRefresh(refresh);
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
    { apolloLink: server.link, apolloCache: createApolloCache(), ...abilityRules },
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

  it('reads one run at a time, and once more for the events during a run', async () => {
    const server = await open();
    act(() => server.answer(LIST, 0, page(['a'])));
    await waitFor(() => expect(texts()).toHaveLength(1));
    const event = () =>
      act(() =>
        server.deliver('ResellerInstituteCreated', {
          resellerInstituteCreated: { __typename: 'InstituteModel', id: 'b' },
        }),
      );

    event();
    await waitFor(() => expect(server.count(LIST)).toBe(2));
    event();
    event();
    expect(server.count(LIST)).toBe(2);

    act(() => server.answer(LIST, 1, page(['a', 'b'])));
    await waitFor(() => expect(server.count(LIST)).toBe(3));
    act(() => server.answer(LIST, 2, page(['a', 'b', 'c'])));
    await waitFor(() => expect(texts()).toHaveLength(3));
    expect(server.count(LIST)).toBe(3);
  });
});

describe('live groups of a reseller (ROV-190)', () => {
  const PAGES = 'ResellerGroupPages';
  const ALL = 'ResellerInstituteGroups';

  const groups = (ids: string[], hasNextPage = false) => ({
    resellerListInstituteGroups: {
      __typename: 'InstituteGroupConnection' as const,
      edges: ids.map((id) => ({
        __typename: 'InstituteGroupEdge' as const,
        cursor: id,
        node: {
          __typename: 'InstituteGroupModel' as const,
          id,
          name: id,
          code: id,
          type: 'TRUST',
          status: 'ACTIVE',
          registrationNumber: null,
          instituteCount: 0,
          resellerId: 'r1',
        },
      })),
      totalCount: ids.length,
      pageInfo: { __typename: 'PageInfo' as const, hasNextPage, endCursor: ids.at(-1) ?? null },
    },
  });

  const numbered = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) => `g${from + index}`);

  function Groups() {
    const { groups: rows, loadMore, refresh } = useResellerGroupPages();
    useLiveRefresh(refresh);
    return (
      <>
        <ul>
          {rows.map((group) => (
            <li key={group.id}>{group.name}</li>
          ))}
        </ul>
        <button type="button" onClick={() => void loadMore()}>
          more
        </button>
      </>
    );
  }

  it('keeps the loaded groups when an event arrives', async () => {
    const server = controlledLink();
    renderWithProviders(
      <LiveInstitutes>
        <Groups />
      </LiveInstitutes>,
      { apolloLink: server.link, apolloCache: createApolloCache() },
    );
    await waitFor(() => expect(server.count(PAGES)).toBe(1));
    act(() => server.answer(PAGES, 0, groups(numbered(1, 20), true)));
    await waitFor(() => expect(texts()).toHaveLength(20));
    await userEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(server.count(PAGES)).toBe(2));
    act(() => server.answer(PAGES, 1, groups(numbered(21, 20), true)));
    await waitFor(() => expect(texts()).toHaveLength(40));

    act(() =>
      server.deliver('ResellerInstituteCreated', {
        resellerInstituteCreated: { __typename: 'InstituteModel', id: 'b' },
      }),
    );
    await waitFor(() => expect(server.count(PAGES)).toBe(3));
    expect(server.variables(PAGES)[2]).toEqual({ filter: { first: 40 } });
    act(() => server.answer(PAGES, 2, groups(numbered(1, 40), true)));

    expect(texts()).toEqual(numbered(1, 40));
  });

  it('keeps the list of the groups page apart from the paged one', async () => {
    const server = controlledLink();
    function Both() {
      const { groups: paged } = useResellerGroupPages();
      const { data } = useResellerInstituteGroups();
      const all = data?.resellerListInstituteGroups.edges.length ?? 0;
      return <p>{`${paged.length} of ${all}`}</p>;
    }
    const cache = createApolloCache();
    renderWithProviders(<Both />, { apolloLink: server.link, apolloCache: cache });
    await waitFor(() => expect(server.count(ALL)).toBe(1));
    act(() => server.answer(PAGES, 0, groups(numbered(1, 20), true)));
    expect(await screen.findByText(/^20 of/)).toBeInTheDocument();
    act(() => server.answer(ALL, 0, groups(numbered(1, 30))));
    expect(await screen.findByText(/of 30$/)).toBeInTheDocument();

    // What each query holds once the cache has told both of them.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByText('20 of 30')).toBeInTheDocument();
    const entries = Object.keys(cache.extract().ROOT_QUERY ?? {});
    expect(entries.filter((key) => key.startsWith('resellerListInstituteGroups'))).toHaveLength(2);
  });
});
