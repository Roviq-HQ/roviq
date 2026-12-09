/**
 * The sidebar hides links a role cannot open: AdminLayout drops a nav item whose `ability`
 * the viewer lacks (covered in admin-layout.spec), so every gated page's item must carry one.
 */
import type { LayoutConfig } from '@roviq/ui';
import { waitFor } from '@testing-library/react';
import { MyFeaturesDocument } from '@web/components/features/features-provider.generated';
import { NotificationBell } from '@web/components/notifications/notification-bell';
import { isValidElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../__test-utils__/render-with-providers';

const captured = vi.hoisted(() => ({ config: null as LayoutConfig | null }));
const session = vi.hoisted(() => ({ logout: vi.fn(), unregisterPushToken: vi.fn() }));

vi.mock('@roviq/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@roviq/ui')>()),
  AdminLayout: ({ config, children }: { config: LayoutConfig; children: React.ReactNode }) => {
    captured.config = config;
    return <>{children}</>;
  },
}));

vi.mock('@roviq/auth', () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    logout: session.logout,
    user: { id: 'user-1', username: 'teacher', tenantId: 'tenant-1', abilityRules: [] },
    memberships: [],
    switchInstitute: vi.fn(),
  }),
}));
vi.mock('@web/components/impersonation/use-impersonation-session', () => ({
  useImpersonationSession: () => ({ active: false }),
}));
vi.mock('../../../../../hooks/use-push-notifications', () => ({
  usePushNotifications: () => ({ unregisterPushToken: session.unregisterPushToken }),
}));
vi.mock('../institute-locales-provider', () => ({
  CurrentInstituteLocalesProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../tenant-theme-provider', () => ({
  TenantThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import InstituteDashboard from '../layout';

function sidebarItem(href: string) {
  const items = captured.config?.navGroups.flatMap((group) => group.items) ?? [];
  const item = items.find((entry) => entry.href === href);
  if (!item) throw new Error(`no sidebar item for ${href}`);
  return item;
}

describe('Institute sidebar abilities', () => {
  it.each([
    ['/certificates/tc', 'TC'],
    ['/admission/enquiries', 'Enquiry'],
    ['/admission/applications', 'Application'],
    ['/admission/statistics', 'Enquiry'],
    ['/audit', 'AuditLog'],
    ['/people/students', 'Student'],
    ['/attendance', 'Attendance'],
    ['/attendance/history', 'Attendance'],
  ])('gates %s behind read %s', (href, subject) => {
    renderWithProviders(
      <InstituteDashboard>
        <div />
      </InstituteDashboard>,
    );

    expect(sidebarItem(href).ability).toEqual({ action: 'read', subject });
  });

  it('shows the staff report cards to staff and the own ones to students and guardians', () => {
    renderWithProviders(
      <InstituteDashboard>
        <div />
      </InstituteDashboard>,
    );
    const pair = { action: 'read', subject: 'ReportCard' };

    expect(sidebarItem('/examinations/report-cards').ability).toEqual({ ...pair, reach: 'all' });
    expect(sidebarItem('/examinations/report-cards/my').ability).toEqual({ ...pair, reach: 'own' });
    expect(captured.config?.navRegistry?.reportCards.ability).toEqual({ ...pair, reach: 'all' });
    expect(captured.config?.navRegistry?.myReportCards.ability).toEqual({ ...pair, reach: 'own' });
  });

  it('keeps the pages every member may open ungated', () => {
    renderWithProviders(
      <InstituteDashboard>
        <div />
      </InstituteDashboard>,
    );

    expect(sidebarItem('/dashboard').ability).toBeUndefined();
    expect(sidebarItem('/profile').ability).toBeUndefined();
  });
});

describe('Institute sidebar paid features', () => {
  it('marks both report-card pages as the report-cards feature', () => {
    renderWithProviders(
      <InstituteDashboard>
        <div />
      </InstituteDashboard>,
    );

    expect(sidebarItem('/examinations/report-cards').feature).toBe('examination.report_cards');
    expect(sidebarItem('/examinations/report-cards/my').feature).toBe('examination.report_cards');
    expect(sidebarItem('/examinations').feature).toBeUndefined();
  });

  it('hands the sidebar the features the institute has, once they load', async () => {
    renderWithProviders(
      <InstituteDashboard>
        <div />
      </InstituteDashboard>,
      {
        apolloMocks: [
          { request: { query: MyFeaturesDocument }, result: { data: { myFeatures: [] } } },
        ],
      },
    );

    expect(captured.config?.features).toBeUndefined();
    await waitFor(() => expect(captured.config?.features).toEqual([]));
  });
});

describe('Institute topbar', () => {
  it('drops the browser push token, then logs out', () => {
    renderWithProviders(
      <InstituteDashboard>
        <div />
      </InstituteDashboard>,
    );

    captured.config?.onLogout?.();

    expect(session.unregisterPushToken).toHaveBeenCalledTimes(1);
    expect(session.logout).toHaveBeenCalledTimes(1);
    expect(session.unregisterPushToken.mock.invocationCallOrder[0]).toBeLessThan(
      session.logout.mock.invocationCallOrder[0],
    );
  });

  it('hands the topbar our notification bell', () => {
    renderWithProviders(
      <InstituteDashboard>
        <div />
      </InstituteDashboard>,
    );

    const bell = captured.config?.notificationBell;
    expect(isValidElement(bell) && bell.type).toBe(NotificationBell);
  });
});
