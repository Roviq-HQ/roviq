import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en/resellerInstitutes.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';

vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>();
  return { ...actual, useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) };
});

// The shared setup stubs the locale-aware Link to render nothing; the group links are under test.
vi.mock('@roviq/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@roviq/i18n')>()),
  Link: ({ href, children, ...rest }: React.ComponentProps<'a'>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { G1 } = vi.hoisted(() => ({ G1: '01a20000-0000-7000-8000-000000000001' }));
const list = vi.hoisted(() => ({ use: vi.fn() }));
const groups = vi.hoisted(() => ({ use: vi.fn() }));
const groupName = vi.hoisted(() => ({ use: vi.fn() }));
vi.mock('../use-reseller-institutes', () => ({ useResellerInstitutes: list.use }));
vi.mock('../use-reseller-groups', () => ({
  useResellerGroupOptions: () => ({
    options: [{ value: G1, label: 'Sunrise Trust' }],
    loading: false,
  }),
  useResellerGroupName: (id: string | null) => groupName.use(id),
  useResellerGroupPages: () => groups.use(),
}));

import ResellerInstitutesPage from '../page';

const ids = testIds.resellerInstitutes;
const combobox = testIds.searchCombobox;

const INSTITUTE = {
  id: 'i1',
  name: { en: 'Saraswati Vidya Mandir' },
  code: 'SVM-1',
  type: 'SCHOOL',
  status: 'ACTIVE',
  group: { id: G1, name: 'Sunrise Trust' },
  createdAt: '2026-01-01T00:00:00.000Z',
};

const page = (result: Record<string, unknown> = {}) => ({
  institutes: [INSTITUTE],
  totalCount: 1,
  hasNextPage: false,
  loading: false,
  loadMore: vi.fn(),
  refetch: vi.fn(),
  ...result,
});

const groupPage = (result: Record<string, unknown> = {}) => ({
  groups: [
    { id: G1, name: 'Sunrise Trust', code: 'sunrise', type: 'TRUST', instituteCount: 1 },
    { id: 'g2', name: 'Empty Trust', code: 'empty', type: 'TRUST', instituteCount: 0 },
  ],
  hasNextPage: false,
  loading: false,
  loadMore: vi.fn(),
  refetch: vi.fn(),
  ...result,
});

function setup(searchParams = '') {
  const onUrlUpdate = vi.fn();
  renderWithProviders(
    <NuqsTestingAdapter searchParams={searchParams} onUrlUpdate={onUrlUpdate} hasMemory>
      <ResellerInstitutesPage />
    </NuqsTestingAdapter>,
  );
  return onUrlUpdate;
}

/** The server's answer "not found", which arrives after the first render. */
function useGoneLater(id: string | null) {
  const [gone, setGone] = React.useState<string | null>(null);
  React.useEffect(() => {
    const timer = setTimeout(() => setGone(id));
    return () => clearTimeout(timer);
  }, [id]);
  return { name: null, isGone: id !== null && gone === id };
}

const lastFilter = () => list.use.mock.lastCall?.[0];

beforeEach(() => {
  list.use.mockReset();
  list.use.mockReturnValue(page());
  groups.use.mockReturnValue(groupPage());
  groupName.use.mockReturnValue({ name: null, isGone: false });
});

describe('ResellerInstitutesPage cards on a phone (ROV-236)', () => {
  it('shows name, code and status, and opens the detail', () => {
    setup();
    const card = within(screen.getByTestId(ids.card('i1')));
    expect(card.getByRole('link', { name: 'Saraswati Vidya Mandir' })).toHaveAttribute(
      'href',
      '/en/institutes/i1',
    );
    expect(card.getByText('SVM-1')).toBeInTheDocument();
    expect(card.getByText(messages.statuses.ACTIVE)).toBeInTheDocument();
  });

  it('names the status and type filters', () => {
    setup();
    for (const name of [messages.filters.allStatuses, messages.filters.allTypes]) {
      expect(screen.getByRole('combobox', { name })).toBeInTheDocument();
    }
  });
});

describe('ResellerInstitutesPage filters (ROV-191)', () => {
  it('shows the group of each institute', () => {
    setup();
    expect(screen.getByRole('cell', { name: 'Sunrise Trust' })).toBeInTheDocument();
  });

  it('picks a group by name', async () => {
    setup();
    await userEvent.click(screen.getByTestId(ids.filterGroup));
    await userEvent.click(screen.getByTestId(combobox.option(G1)));

    await waitFor(() => expect(lastFilter()).toEqual({ groupId: G1 }));
  });

  it('picks the institutes that are in no group', async () => {
    setup();
    await userEvent.click(screen.getByTestId(ids.filterGroup));
    await userEvent.click(screen.getByRole('option', { name: messages.filters.noGroup }));

    await waitFor(() => expect(lastFilter()).toEqual({ ungrouped: true }));
  });

  it('picks a state and types a district', async () => {
    setup();
    await userEvent.click(screen.getByTestId(ids.filterState));
    await userEvent.click(screen.getByTestId(combobox.option('RAJASTHAN')));
    await userEvent.type(screen.getByTestId(ids.filterDistrict), 'Jaip');

    await waitFor(() => expect(lastFilter()).toEqual({ state: 'RAJASTHAN', district: 'Jaip' }));
  });

  it('reads the filters from the link and drops a value it does not know', () => {
    setup(`?group=${G1}&state=RAJASTHAN&status=GONE`);

    expect(lastFilter()).toEqual({ groupId: G1, state: 'RAJASTHAN' });
    expect(screen.getByRole('combobox', { name: 'Group: Sunrise Trust' })).toBeInTheDocument();
  });

  it.each(['gone', '42', "g1'--", `${G1}0`])('drops a group that is no id (%s)', (group) => {
    setup(`?group=${encodeURIComponent(group)}`);

    expect(lastFilter()).toEqual({});
    expect(groupName.use).toHaveBeenLastCalledWith(null);
  });

  it('drops a group that is not there any more, from the list and the link', async () => {
    groupName.use.mockImplementation(useGoneLater);
    const onUrlUpdate = setup('?group=01a20000-0000-7000-8000-00000000dead&state=RAJASTHAN');

    await waitFor(() => expect(lastFilter()).toEqual({ state: 'RAJASTHAN' }));
    await waitFor(() =>
      expect(onUrlUpdate.mock.lastCall?.[0].searchParams.toString()).toBe('state=RAJASTHAN'),
    );
  });

  it('clears every filter, the typed ones too', async () => {
    setup(`?search=sun&district=Jaipur&group=${G1}`);
    await userEvent.click(screen.getByTestId(ids.clearFiltersBtn));

    await waitFor(() => expect(lastFilter()).toEqual({}));
    expect(screen.getByTestId(ids.filterSearch)).toHaveValue('');
    expect(screen.getByTestId(ids.filterDistrict)).toHaveValue('');
  });

  it('asks for the waiting requests on their tab, whatever the filters', () => {
    setup('?tab=pending&state=RAJASTHAN');

    expect(lastFilter()).toEqual({ status: 'PENDING_APPROVAL' });
  });
});

describe('ResellerInstitutesPage states', () => {
  it('says that the list did not load, and loads it again', async () => {
    const refetch = vi.fn();
    list.use.mockReturnValue(page({ institutes: [], error: new Error('x'), refetch }));
    setup();

    expect(screen.getByTestId(ids.loadError)).toHaveTextContent(messages.loadFailed);
    await userEvent.click(screen.getByTestId(ids.retryBtn));
    expect(refetch).toHaveBeenCalled();
  });

  it.each([
    ['no institute at all', '', messages.empty.noData],
    ['no match', '?state=KERALA', messages.empty.title],
    ['no waiting request', '?tab=pending', messages.empty.noPending],
  ])('tells %s', (_name, search, title) => {
    list.use.mockReturnValue(page({ institutes: [], totalCount: 0 }));
    setup(search);

    expect(screen.getByText(title)).toBeInTheDocument();
  });
});

describe('ResellerInstitutesPage by group (ROV-196)', () => {
  it('opens the first group, and the others when asked', async () => {
    setup('?view=grouped&state=RAJASTHAN');

    expect(lastFilter()).toEqual({ state: 'RAJASTHAN', groupId: G1 });
    const second = screen.getByTestId(ids.groupToggle('g2'));
    expect(second).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(second);

    expect(second).toHaveAttribute('aria-expanded', 'true');
    expect(lastFilter()).toEqual({ state: 'RAJASTHAN', groupId: 'g2' });
  });

  it('closes a group', async () => {
    setup('?view=grouped');
    await userEvent.click(screen.getByTestId(ids.groupToggle(G1)));

    expect(screen.queryByTestId(ids.groupTable(G1))).not.toBeInTheDocument();
  });

  it('ends with the institutes of no group, and links each group to its page', async () => {
    setup('?view=grouped');
    await userEvent.click(screen.getByTestId(ids.groupToggle('none')));

    expect(lastFilter()).toEqual({ ungrouped: true });
    expect(screen.getByTestId(ids.groupLink(G1))).toHaveAttribute(
      'href',
      `/institute-groups/${G1}`,
    );
    expect(screen.queryByTestId(ids.groupLink('none'))).not.toBeInTheDocument();
  });

  it('keeps the view in the link, and leaves the group filter to the list', async () => {
    const onUrlUpdate = setup(`?group=${G1}`);
    await userEvent.click(screen.getByTestId(ids.viewBtn('grouped')));

    await waitFor(() =>
      expect(onUrlUpdate.mock.lastCall?.[0].searchParams.get('view')).toBe('grouped'),
    );
    expect(screen.queryByTestId(ids.filterGroup)).not.toBeInTheDocument();
    expect(screen.getByTestId(ids.viewBtn('grouped'))).toHaveAttribute('aria-pressed', 'true');
  });

  it('offers more groups before the ones of no group', async () => {
    const loadMore = vi.fn();
    groups.use.mockReturnValue(groupPage({ hasNextPage: true, loadMore }));
    setup('?view=grouped');

    expect(screen.queryByTestId(ids.groupToggle('none'))).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId(ids.moreGroupsBtn));
    expect(loadMore).toHaveBeenCalled();
  });

  it('says that the groups did not load', () => {
    groups.use.mockReturnValue(groupPage({ groups: [], error: new Error('x') }));
    setup('?view=grouped');

    expect(screen.getByTestId(ids.loadError)).toHaveTextContent(messages.groups.loadFailed);
  });

  it.each([
    [G1, messages.grouped.noMatch],
    ['g2', messages.grouped.empty],
  ])('tells an empty group from one without a match (%s)', async (id, text) => {
    list.use.mockReturnValue(page({ institutes: [], totalCount: 0 }));
    setup('?view=grouped');
    if (id === 'g2') {
      await userEvent.click(screen.getByTestId(ids.groupToggle(G1)));
      await userEvent.click(screen.getByTestId(ids.groupToggle('g2')));
    }

    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
