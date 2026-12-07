/**
 * The admin Quick actions open the same add pages as the list buttons, gated by the same ability.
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
    user: { id: 'user-1', username: 'admin', abilityRules: session.abilityRules },
  }),
}));
vi.mock('../../../../../hooks/use-push-notifications', () => ({
  usePushNotifications: () => ({ unregisterPushToken: vi.fn() }),
}));

import AdminDashboardLayout from '../layout';

// The layout's own AbilityProvider reads the signed-in user's rules.
function renderLayout(abilityRules: RawRuleOf<AppAbility>[]) {
  session.abilityRules = abilityRules;
  return renderWithProviders(
    <AdminDashboardLayout>
      <div />
    </AdminDashboardLayout>,
  );
}

describe('Admin quick actions', () => {
  it.each([
    ['New institute', '/institutes/new', 'Institute'],
    ['Add reseller', '/resellers/new', 'Reseller'],
  ] as const)('lists %s for a role that may create a %s', (title, href, subject) => {
    renderLayout([{ action: 'create', subject }]);

    expect(screen.getByRole('link', { name: title })).toHaveAttribute('href', href);
  });

  it.each([
    ['New institute', 'Reseller'],
    ['Add reseller', 'Institute'],
  ] as const)('hides %s from a role without the create ability', (title, otherSubject) => {
    renderLayout([
      { action: 'read', subject: 'all' },
      { action: 'create', subject: otherSubject },
    ]);

    expect(screen.queryByRole('link', { name: title })).not.toBeInTheDocument();
    expect(screen.getByText('Display settings')).toBeInTheDocument();
  });
});
