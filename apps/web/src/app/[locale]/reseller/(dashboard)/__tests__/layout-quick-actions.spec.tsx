/**
 * The reseller Quick actions open the same add page as the list button, gated by the same ability.
 * AdminLayout's own filtering (reach included) is covered in admin-layout.spec.
 */
import type { RawRuleOf } from '@casl/ability';
import type { AppAbility } from '@roviq/common-types';
import type { LayoutConfig } from '@roviq/ui';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../__test-utils__/render-with-providers';

const session = vi.hoisted(() => ({ abilityRules: [] as RawRuleOf<AppAbility>[] }));

vi.mock('@roviq/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@roviq/ui')>();
  return {
    ...actual,
    AdminLayout: function QuickActionList({ config }: { config: LayoutConfig }) {
      const ability = actual.useAbility();
      const shown = (config.quickActions ?? []).filter(
        (action) => !action.ability || ability.can(action.ability.action, action.ability.subject),
      );
      return (
        <ul>
          {shown.map((action) => (
            <li key={action.id}>
              {action.href ? <a href={action.href}>{action.title}</a> : action.title}
            </li>
          ))}
        </ul>
      );
    },
  };
});

vi.mock('@roviq/auth', () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    logout: vi.fn(),
    user: { id: 'user-1', username: 'reseller', abilityRules: session.abilityRules },
  }),
}));
vi.mock('../../../../../hooks/use-push-notifications', () => ({
  usePushNotifications: () => ({ unregisterPushToken: vi.fn() }),
}));

import ResellerDashboardLayout from '../layout';

// The layout's own AbilityProvider reads the signed-in user's rules.
function renderLayout(abilityRules: RawRuleOf<AppAbility>[]) {
  session.abilityRules = abilityRules;
  return renderWithProviders(
    <ResellerDashboardLayout>
      <div />
    </ResellerDashboardLayout>,
  );
}

describe('Reseller quick actions', () => {
  it('lists Request new institute for a role that may create an Institute', () => {
    renderLayout([{ action: 'create', subject: 'Institute' }]);

    expect(screen.getByRole('link', { name: 'Request new institute' })).toHaveAttribute(
      'href',
      '/institutes/new',
    );
  });

  it('hides Request new institute from a role that may only read institutes', () => {
    renderLayout([{ action: 'read', subject: 'all' }]);

    expect(screen.queryByRole('link', { name: 'Request new institute' })).not.toBeInTheDocument();
    expect(screen.getByText('Display settings')).toBeInTheDocument();
  });
});
