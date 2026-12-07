'use client';

import { ProtectedRoute, useAuth } from '@roviq/auth';
import { NAV_SLUGS } from '@roviq/common-types';
import type { LayoutConfig, NavRegistryEntry } from '@roviq/ui';
import { AbilityProvider, AdminLayout } from '@roviq/ui';
import {
  DisplaySettingsProvider,
  useDisplaySettings,
} from '@web/components/display-settings/display-settings-context';
import { LiveConnectionIndicator } from '@web/components/live-updates/live-connection-indicator';
import { LiveUpdatesBanner } from '@web/components/live-updates/live-updates-banner';
import { NotificationBell } from '@web/components/notifications/notification-bell';
import {
  Activity,
  BarChart2,
  Building2,
  ClipboardCheck,
  Eye,
  FileText,
  FolderTree,
  LayoutDashboard,
  Settings,
  SlidersHorizontal,
  Store,
  UserCog,
  Users,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useLocaleChange } from '../../../../hooks/use-locale-change';
import { usePushNotifications } from '../../../../hooks/use-push-notifications';

// Hooks below (push registration, notification bell) call the API, so they run only once the route allows it.
export default function AdminDashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute>
      <DisplaySettingsProvider>
        <DashboardShell>{children}</DashboardShell>
      </DisplaySettingsProvider>
    </ProtectedRoute>
  );
}

function DashboardShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations('nav');
  const tCommon = useTranslations('common');
  const tQuick = useTranslations('common.quickActions');
  const { openDisplaySettings } = useDisplaySettings();
  const { logout, user } = useAuth();

  const { unregisterPushToken } = usePushNotifications();
  const changeLocale = useLocaleChange();
  const signOut = () => {
    unregisterPushToken();
    void logout();
  };

  // Admin registry covers the platform-admin destinations. The audit-log page
  // lives at `/audit-logs` (note the trailing 's'), unlike institute/reseller.
  const NAV_REGISTRY: Record<string, NavRegistryEntry> = {
    [NAV_SLUGS.dashboard]: {
      href: '/dashboard',
      icon: LayoutDashboard,
      label: t('dashboard'),
    },
    [NAV_SLUGS.institutes]: {
      href: '/institutes',
      icon: Building2,
      label: t('institutes'),
      ability: { action: 'read', subject: 'Institute' },
    },
    [NAV_SLUGS.resellers]: {
      href: '/resellers',
      icon: Store,
      label: t('resellers'),
      ability: { action: 'read', subject: 'Reseller' },
    },
    [NAV_SLUGS.audit]: {
      href: '/audit-logs',
      icon: FileText,
      label: t('auditLogs'),
      ability: { action: 'read', subject: 'AuditLog' },
    },
    [NAV_SLUGS.settings]: {
      href: '/settings/sessions',
      icon: Settings,
      label: t('settings'),
    },
    [NAV_SLUGS.account]: {
      href: '/account',
      icon: UserCog,
      label: t('account'),
    },
  };

  const ADMIN_DEFAULT_SLUGS: string[] = [
    NAV_SLUGS.dashboard,
    NAV_SLUGS.resellers,
    NAV_SLUGS.institutes,
    NAV_SLUGS.audit,
  ];

  const config: LayoutConfig = {
    onLocaleChange: changeLocale,
    appName: tCommon('appNameAdmin'),
    user: user ? { username: user.username, email: user.email } : undefined,
    onLogout: signOut,
    notificationBell: <NotificationBell />,
    connectionIndicator: <LiveConnectionIndicator />,
    quickActions: [
      {
        id: 'display-settings',
        title: tQuick('displaySettings'),
        icon: SlidersHorizontal,
        onSelect: openDisplaySettings,
      },
      {
        id: 'new-institute',
        title: tQuick('newInstitute'),
        icon: Building2,
        href: '/institutes/new',
        ability: { action: 'create', subject: 'Institute' },
      },
      {
        id: 'add-reseller',
        title: tQuick('addReseller'),
        icon: Store,
        href: '/resellers/new',
        ability: { action: 'create', subject: 'Reseller' },
      },
    ],
    navGroups: [
      {
        title: t('overview'),
        items: [
          { title: t('dashboard'), href: '/dashboard', icon: LayoutDashboard },
          { title: t('institutes'), href: '/institutes', icon: Building2 },
          { title: t('resellers'), href: '/resellers', icon: Store },
          { title: t('instituteGroups'), href: '/institute-groups', icon: FolderTree },
          { title: t('users'), href: '/users', icon: Users },
        ],
      },
      {
        title: t('system'),
        items: [
          { title: t('auditLogs'), href: '/audit-logs', icon: FileText },
          {
            title: t('impersonationSessions'),
            href: '/impersonation-sessions',
            icon: Eye,
            ability: { action: 'read', subject: 'AuditLog' },
          },
          { title: t('attendance'), href: '/attendance', icon: ClipboardCheck },
          { title: t('observability'), href: '/observability', icon: BarChart2 },
          {
            title: t('monitoring'),
            href: '/monitoring',
            icon: Activity,
            ability: { action: 'read', subject: 'SystemHealth' },
          },
          { title: t('settings'), href: '/settings/sessions', icon: Settings },
          { title: t('account'), href: '/account', icon: UserCog },
        ],
      },
    ],
    navRegistry: NAV_REGISTRY,
    bottomNav: {
      slugs: user?.primaryNavSlugs ?? [],
      defaultSlugs: ADMIN_DEFAULT_SLUGS,
      moreLabel: t('more'),
    },
    searchEnabled: true,
  };

  return (
    <AbilityProvider rules={user?.abilityRules ?? []}>
      <AdminLayout config={config} banner={<LiveUpdatesBanner />}>
        {children}
      </AdminLayout>
    </AbilityProvider>
  );
}
