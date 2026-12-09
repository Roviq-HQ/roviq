import { createMongoAbility, type RawRuleOf } from '@casl/ability';
import type { AppAbility } from '@roviq/common-types';
import { describe, expect, it } from 'vitest';
import { abilityReach, isNavLocked, isNavVisible } from '../nav-ability';

const ability = (...rules: RawRuleOf<AppAbility>[]) => createMongoAbility<AppAbility>(rules);

const STAFF = ability({ action: 'manage', subject: 'ReportCard' });
const ADMIN = ability({ action: 'manage', subject: 'all' });
const STUDENT = ability({
  action: 'read',
  subject: 'ReportCard',
  conditions: { userId: 'user-1', status: 'PUBLISHED' },
});
const GUARDIAN_WITHOUT_CHILDREN = ability({
  action: 'read',
  subject: 'ReportCard',
  conditions: { studentProfileId: { $in: [] }, status: 'PUBLISHED' },
});
const NOBODY = ability({ action: 'read', subject: 'Holiday' });

describe('abilityReach', () => {
  it.each([
    ['a role that manages the subject', STAFF, 'all'],
    ['full control', ADMIN, 'all'],
    ['a rule limited to own rows', STUDENT, 'own'],
    ['a rule limited to no row yet', GUARDIAN_WITHOUT_CHILDREN, 'own'],
    ['no rule', NOBODY, 'none'],
  ] as const)('%s', (_name, viewer, reach) => {
    expect(abilityReach(viewer, 'read', 'ReportCard')).toBe(reach);
  });

  it('a limited rule beside an unlimited one reaches every row', () => {
    const both = ability(
      { action: 'read', subject: 'ReportCard', conditions: { userId: 'user-1' } },
      { action: 'read', subject: 'ReportCard' },
    );
    expect(abilityReach(both, 'read', 'ReportCard')).toBe('all');
  });

  it('a rule that takes fields away gives no reach', () => {
    const none = ability({ action: 'read', subject: 'ReportCard', inverted: true });
    expect(abilityReach(none, 'read', 'ReportCard')).toBe('none');
  });
});

describe('isNavVisible', () => {
  const nav = { action: 'read', subject: 'ReportCard' } as const;

  it.each([
    ['staff', STAFF, true, false],
    ['full control', ADMIN, true, false],
    ['a student', STUDENT, false, true],
    ['a guardian', GUARDIAN_WITHOUT_CHILDREN, false, true],
    ['nobody', NOBODY, false, false],
  ])('%s', (_name, viewer, staffPage, ownPage) => {
    expect(isNavVisible(viewer, { ...nav, reach: 'all' })).toBe(staffPage);
    expect(isNavVisible(viewer, { ...nav, reach: 'own' })).toBe(ownPage);
  });

  it('without a reach, the pair alone decides', () => {
    expect(isNavVisible(STUDENT, nav)).toBe(true);
    expect(isNavVisible(NOBODY, nav)).toBe(false);
    expect(isNavVisible(NOBODY, undefined)).toBe(true);
  });
});

describe('isNavLocked', () => {
  const item = { feature: 'examination.report_cards' } as const;

  it('locks an item whose feature the institute lacks', () => {
    expect(isNavLocked(item, [])).toBe(true);
  });

  it('opens an item whose feature the institute has', () => {
    expect(isNavLocked(item, ['examination.report_cards'])).toBe(false);
  });

  it('locks nothing while the features are unknown or the item has none', () => {
    expect(isNavLocked(item, undefined)).toBe(false);
    expect(isNavLocked({}, [])).toBe(false);
  });
});
