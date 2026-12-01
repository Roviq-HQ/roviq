/** The plans screen (ROV-220): its three views, and which actions a plan offers. */
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../../messages/en/billing.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const hooks = vi.hoisted(() => ({
  useSubscriptionPlans: vi.fn(),
  archive: vi.fn(),
  restore: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('../use-plans', () => ({
  PLAN_VIEWS: ['active', 'archived', 'trash'],
  useSubscriptionPlans: hooks.useSubscriptionPlans,
  useArchivePlan: () => [hooks.archive],
  useRestorePlan: () => [hooks.restore],
  useDeletePlan: () => [hooks.remove],
  useCreatePlan: () => [vi.fn()],
  useUpdatePlan: () => [vi.fn()],
}));

import PlansPage from '../page';

const { resellerBillingPlans: ids } = testIds;

const plan = (id: string, values: Record<string, unknown> = {}) => ({
  id,
  name: { en: `Plan ${id}` },
  description: null,
  amount: '99900',
  currency: 'INR',
  interval: 'MONTHLY',
  trialDays: 0,
  sortOrder: 0,
  entitlements: {},
  status: 'ACTIVE',
  subscriberCount: 0,
  activeSubscriberCount: 0,
  version: 1,
  deletedAt: null,
  createdAt: '2026-04-01T00:00:00Z',
  updatedAt: '2026-04-01T00:00:00Z',
  ...values,
});

const showing = (views: Record<string, unknown[]>) =>
  hooks.useSubscriptionPlans.mockImplementation((view: string) => ({
    plans: views[view] ?? [],
    loading: false,
    error: undefined,
    refetch: vi.fn(),
  }));

const FULL = [{ action: 'manage' as const, subject: 'SubscriptionPlan' as const }];
const READER = [{ action: 'read' as const, subject: 'SubscriptionPlan' as const }];

const open = (abilityRules: typeof FULL | typeof READER = FULL) =>
  renderWithProviders(
    <NuqsTestingAdapter hasMemory>
      <PlansPage />
    </NuqsTestingAdapter>,
    { abilityRules },
  );

describe('PlansPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    showing({ active: [plan('a')], archived: [plan('b', { status: 'INACTIVE' })] });
  });

  it('shows the active plans first, and the archived and deleted ones on their tabs', async () => {
    showing({
      active: [plan('a')],
      archived: [plan('b', { status: 'INACTIVE' })],
      trash: [plan('c', { deletedAt: '2026-05-01T00:00:00Z' })],
    });
    open();

    expect(screen.getByText('Plan a')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(ids.viewTab('archived')));
    expect(await screen.findByText('Plan b')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(ids.viewTab('trash')));
    expect(await screen.findByText('Plan c')).toBeInTheDocument();
    expect(screen.getByText(messages.plans.deleted)).toBeInTheDocument();
    expect(screen.queryByTestId(ids.rowMenuBtn('c'))).not.toBeInTheDocument();
  });

  it('says which view is empty', async () => {
    showing({});
    open();

    expect(screen.getByText(messages.plans.emptyView.active)).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(ids.viewTab('archived')));
    expect(await screen.findByText(messages.plans.emptyView.archived)).toBeInTheDocument();
  });

  it('has no trash for a member who may not delete plans', () => {
    open(READER);

    expect(screen.queryByTestId(ids.viewTab('trash'))).not.toBeInTheDocument();
  });

  it('offers no delete for a plan an institute has used, and says why', async () => {
    showing({ active: [plan('a', { subscriberCount: 3, activeSubscriberCount: 1 })] });
    open();

    expect(screen.getByText('1 active, 3 in all')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(ids.rowMenuBtn('a')));
    expect(await screen.findByTestId(ids.deleteItem)).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(messages.plans.actions.deleteHasHistory)).toBeInTheDocument();
  });

  it('restores an archived plan', async () => {
    open();
    await userEvent.click(screen.getByTestId(ids.viewTab('archived')));
    await userEvent.click(await screen.findByTestId(ids.rowMenuBtn('b')));
    await userEvent.click(await screen.findByTestId(ids.restoreItem));
    await userEvent.click(await screen.findByTestId(ids.confirmBtn));

    await waitFor(() => expect(hooks.restore).toHaveBeenCalledWith({ variables: { id: 'b' } }));
    expect(toast.success).toHaveBeenCalledWith(messages.plans.actions.restoreSuccess);
  });

  it('shows why the plans did not load, with a retry', async () => {
    const refetch = vi.fn();
    hooks.useSubscriptionPlans.mockReturnValue({
      plans: [],
      loading: false,
      error: new Error('raw server text'),
      refetch,
    });
    open();

    expect(screen.getByTestId(ids.loadError)).toHaveTextContent(messages.plans.loadError);
    expect(screen.queryByText(/raw server text/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: messages.plans.retry }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
