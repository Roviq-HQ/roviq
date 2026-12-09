import type { AppAction, AppSubject, FeatureKey } from '@roviq/common-types';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface NavItem {
  title: string;
  href: string;
  icon?: LucideIcon;
  badge?: string;
  disabled?: boolean;
  /** Hidden from the sidebar, drawer and command palette when the viewer lacks it. */
  ability?: NavAbility;
  /** Paid feature the page belongs to; without it the item shows a lock and still opens. */
  feature?: FeatureKey;
  /** Set by `AdminLayout` from `feature` and `LayoutConfig.features`. */
  locked?: boolean;
}

/**
 * An entry in the Quick actions group of the command palette: a page (`href`) or an action the
 * app handles (`onSelect`, e.g. opening Display settings). Filtered by `ability` like nav items.
 */
export interface QuickAction {
  id: string;
  title: string;
  icon?: LucideIcon;
  ability?: NavAbility;
  href?: string;
  onSelect?: () => void;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export interface InstituteSwitcherConfig {
  currentTenantId: string;
  currentInstituteName: string;
  memberships: {
    tenantId: string;
    instituteName: string;
    instituteLogoUrl?: string;
    roleName: string;
  }[];
  onSwitch: (tenantId: string) => void;
}

export interface UserInfo {
  username: string;
  email: string;
}

/**
 * Narrowed CASL ability tuple used by nav registry entries. Pulling the union
 * literals through `AppAction`/`AppSubject` lets TS catch typos at the call
 * site instead of failing later inside `ability.can()`.
 */
export interface NavAbility {
  action: AppAction;
  subject: AppSubject;
  /**
   * Limits the entry to viewers whose rules reach every row (`all`: a page for staff) or only
   * their own rows (`own`: a student's, a guardian's children's). Default: both.
   */
  reach?: 'all' | 'own';
}

/**
 * Builder helper preserving literal types of the action/subject pair while
 * still returning the public `NavAbility` shape — handy when constructing
 * registries dynamically.
 */
export function navAbility<A extends AppAction, S extends AppSubject>(
  action: A,
  subject: S,
): NavAbility {
  return { action, subject };
}

/**
 * One entry in the navigation slug registry. Maps a stable symbolic key
 * (stored in `roles.primary_nav_slugs`) to its visible href / icon / label.
 */
export interface NavRegistryEntry {
  href: string;
  icon: LucideIcon;
  /** Pre-translated label for the bottom tab bar. */
  label: string;
  /**
   * Optional CASL ability the viewing user must have for this slug to render.
   * Slugs without ability are silently dropped from the bottom tab bar.
   */
  ability?: NavAbility;
}

export interface BottomNavConfig {
  /** Per-user slug list resolved from `role.primaryNavSlugs`. Up to 4 entries. */
  slugs: string[];
  /** Fallback when `slugs` is empty (custom role with no curated list). */
  defaultSlugs: string[];
  /** Label for the "More" trigger that opens the existing sidebar drawer. */
  moreLabel: string;
}

export interface LayoutConfig {
  appName: string;
  navGroups: NavGroup[];
  /**
   * Paid feature keys the institute has. Given, an item whose `feature` is missing shows a lock;
   * left out (still loading, or a portal without paid features), no item does.
   */
  features?: readonly FeatureKey[];
  user?: UserInfo;
  onLogout?: () => void;
  /** Topbar language switcher; the app decides whether to persist the choice before navigating. */
  onLocaleChange: (locale: string) => void;
  /** Replaces "Log out" in the user menu, e.g. while the tab is an impersonation session. */
  logoutLabel?: string;
  instituteSwitcher?: InstituteSwitcherConfig;
  /** Topbar notification bell; the app supplies it because it fetches its own data. */
  notificationBell?: ReactNode;
  /** Topbar state of the live-updates connection; the app supplies it. */
  connectionIndicator?: ReactNode;
  /**
   * First group of the command palette, opened by the top-bar Quick actions button. The user's
   * pinned pages follow it; a destination is listed once.
   */
  quickActions?: QuickAction[];
  /**
   * Symbolic-slug → render-info map used to resolve bottom-nav slugs into
   * actual links. Required when `bottomNav` is set.
   */
  navRegistry?: Record<string, NavRegistryEntry>;
  /** Phone bottom tab bar configuration. Renders only below the `lg` breakpoint. */
  bottomNav?: BottomNavConfig;
  /**
   * Add a "Search" entry to the drawer body that opens the CommandPalette.
   * (CommandPalette stays mounted regardless — this only controls the menu item.)
   */
  searchEnabled?: boolean;
  /**
   * Optional callback fired when the drawer's "Search" entry is selected.
   * If omitted but `searchEnabled` is true, the drawer dispatches the standard
   * Cmd/Ctrl+K event so any listener (e.g. CommandPalette) opens.
   */
  onSearch?: () => void;
}
