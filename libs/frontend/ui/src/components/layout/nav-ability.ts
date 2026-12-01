import type { AppAbility, AppAction, AppSubject } from '@roviq/common-types';
import type { NavAbility } from './types';

/**
 * How far the viewer's rules for a pair reach: `all` with a rule without conditions (staff),
 * `own` when every rule is limited to rows (a student's own, a guardian's children), else `none`.
 */
export function abilityReach(
  ability: AppAbility,
  action: AppAction,
  subject: AppSubject,
): 'all' | 'own' | 'none' {
  const rules = ability.rulesFor(action, subject).filter((rule) => !rule.inverted);
  if (rules.some((rule) => !rule.conditions)) return 'all';
  return rules.length > 0 ? 'own' : 'none';
}

/** Whether a nav item, tab or quick action with this `ability` is shown to the viewer. */
export function isNavVisible(ability: AppAbility, nav: NavAbility | undefined): boolean {
  if (!nav) return true;
  if (!ability.can(nav.action, nav.subject)) return false;
  return !nav.reach || abilityReach(ability, nav.action, nav.subject) === nav.reach;
}
