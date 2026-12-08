'use client';

import { Building2, Check, ChevronsUpDown, Monitor, Moon, Sun, Zap } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { testIds } from '../../testing/testid-registry';
import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { Breadcrumbs } from './breadcrumbs';
import { LocaleSwitcher } from './locale-switcher';
import { MobileSidebar } from './sidebar';
import type { InstituteSwitcherConfig, LayoutConfig } from './types';

const { layout } = testIds;

function InstituteSwitcherInline({ config }: { config: InstituteSwitcherConfig }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="hidden xl:inline-flex gap-1.5 max-w-[220px]"
          data-testid={layout.instituteSwitcher}
        >
          <Building2 className="size-4 shrink-0" />
          <span className="truncate text-xs">{config.currentInstituteName}</span>
          <ChevronsUpDown className="size-3 shrink-0 opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-56"
        data-testid={layout.instituteSwitcherMenu}
      >
        {config.memberships.map((m) => (
          <DropdownMenuItem
            key={m.tenantId}
            data-testid={layout.instituteOption(m.tenantId)}
            onClick={() => config.onSwitch(m.tenantId)}
          >
            <div className="flex w-full items-center gap-2">
              {m.instituteLogoUrl ? (
                // Not next/image: the logo is already a small stored size on the storage host,
                // and the web app names no remote host for the image optimiser.
                // biome-ignore lint/performance/noImgElement: see above
                <img
                  src={m.instituteLogoUrl}
                  alt={m.instituteName}
                  width={24}
                  height={24}
                  className="h-6 w-6 shrink-0 rounded object-contain"
                />
              ) : (
                <div className="bg-primary/10 text-primary flex h-6 w-6 items-center justify-center rounded text-xs font-bold">
                  {m.instituteName.charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{m.instituteName}</div>
                <div className="text-muted-foreground truncate text-xs">{m.roleName}</div>
              </div>
              {m.tenantId === config.currentTenantId && <Check className="size-4 shrink-0" />}
            </div>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * 3-state theme toggle: System → Light → Dark. Standalone button (used in
 * topbar at xl+) and a sub-menu variant (used inside UserMenu on mobile).
 */
function ThemeToggle() {
  const { setTheme, theme } = useTheme();
  const ActiveIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Theme" data-testid={layout.themeToggle}>
          <ActiveIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-36">
        <DropdownMenuItem
          onClick={() => setTheme('system')}
          data-testid={layout.themeOption('system')}
        >
          <Monitor className="me-2 size-4" />
          System
          {theme === 'system' && <Check className="ms-auto size-4" />}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => setTheme('light')}
          data-testid={layout.themeOption('light')}
        >
          <Sun className="me-2 size-4" />
          Light
          {theme === 'light' && <Check className="ms-auto size-4" />}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme('dark')} data-testid={layout.themeOption('dark')}>
          <Moon className="me-2 size-4" />
          Dark
          {theme === 'dark' && <Check className="ms-auto size-4" />}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu({
  onLogout,
  logoutLabel,
  username,
}: {
  onLogout?: () => void;
  logoutLabel?: string;
  username?: string;
}) {
  const t = useTranslations('auth');
  const locale = useLocale();
  const initial = username ? username.charAt(0).toUpperCase() : 'U';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full"
          data-testid={layout.userMenuTrigger}
        >
          <div className="flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs font-medium">
            {initial}
          </div>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel>{t('myAccount')}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`/${locale}/account`} data-testid={layout.userMenuProfile}>
            {t('profile')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onLogout} data-testid={layout.userMenuLogout}>
          {logoutLabel ?? t('logout')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function QuickActionsButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations('common.quickActions');
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={onClick}
      title={t('buttonTitle')}
      aria-keyshortcuts="Control+K Meta+K"
      className="h-9 gap-1.5"
      data-testid={layout.quickActionsButton}
    >
      <Zap className="size-4" aria-hidden="true" />
      <span className="sr-only sm:not-sr-only">{t('button')}</span>
    </Button>
  );
}

export function Topbar({
  config,
  onOpenQuickActions,
}: {
  config: LayoutConfig;
  onOpenQuickActions: () => void;
}) {
  return (
    <header
      data-testid={layout.topbar}
      className="flex h-14 min-w-0 items-center gap-3 overflow-hidden border-b bg-background px-4"
    >
      <MobileSidebar config={config} />
      {config.instituteSwitcher && <InstituteSwitcherInline config={config.instituteSwitcher} />}
      <div className="min-w-0 flex-1">
        <Breadcrumbs />
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-1">
        <QuickActionsButton onClick={onOpenQuickActions} />
        {config.connectionIndicator}
        {config.notificationBell}
        <ThemeToggle />
        <div className="hidden xl:block">
          <LocaleSwitcher onLocaleChange={config.onLocaleChange} />
        </div>
        <UserMenu
          onLogout={config.onLogout}
          logoutLabel={config.logoutLabel}
          username={config.user?.username}
        />
      </div>
    </header>
  );
}
