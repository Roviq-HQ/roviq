import { describe, expect, it } from 'vitest';
import {
  type AssignableRole,
  canAssignStaffRole,
  canImpersonateInstituteRole,
  canReplaceStaffRole,
  DEFAULT_ROLE_ABILITIES,
  type DefaultRole,
  DefaultRoles,
  INSTITUTE_ROLE_RANK,
  instituteRoleRank,
} from '../common-types.ts';

describe('instituteRoleRank', () => {
  it('should rank every default role', () => {
    expect(Object.keys(INSTITUTE_ROLE_RANK).sort()).toEqual(
      [...new Set(Object.values(DefaultRoles))].sort(),
    );
  });

  it('should order the leadership chain above staff, and staff above students and parents', () => {
    const rank = (role: keyof typeof INSTITUTE_ROLE_RANK) =>
      instituteRoleRank(role, DEFAULT_ROLE_ABILITIES[role]);

    expect(rank('institute_admin')).toBeGreaterThan(rank('principal'));
    expect(rank('principal')).toBeGreaterThan(rank('vice_principal'));
    expect(rank('vice_principal')).toBeGreaterThan(rank('class_teacher'));
    expect(rank('class_teacher')).toBeGreaterThan(rank('support_staff'));
    expect(rank('support_staff')).toBeGreaterThan(rank('student'));
    expect(rank('student')).toBe(rank('parent'));
  });

  it('should rank a role that grants manage:all with the institute admin whatever its name', () => {
    const fullControl = [{ action: 'manage', subject: 'all' }];

    expect(instituteRoleRank('custom_owner', fullControl)).toBe(
      INSTITUTE_ROLE_RANK.institute_admin,
    );
    expect(instituteRoleRank('student', fullControl)).toBe(INSTITUTE_ROLE_RANK.institute_admin);
  });

  it('should rank an unknown custom role as staff', () => {
    const rank = instituteRoleRank('lab_volunteer', [{ action: 'read', subject: 'Student' }]);

    expect(rank).toBe(INSTITUTE_ROLE_RANK.class_teacher);
    expect(rank).toBeLessThan(INSTITUTE_ROLE_RANK.principal);
    expect(rank).toBeGreaterThan(INSTITUTE_ROLE_RANK.student);
  });

  it('should not treat inherited object keys as role names', () => {
    expect(instituteRoleRank('toString', [])).toBe(INSTITUTE_ROLE_RANK.class_teacher);
  });

  it('should let only the institute admin and the principal impersonate by default', () => {
    const canImpersonate = Object.entries(DEFAULT_ROLE_ABILITIES)
      .filter(([, rules]) =>
        rules.some(
          (rule) =>
            (rule.action === 'impersonate' && rule.subject === 'User') ||
            (rule.action === 'manage' && rule.subject === 'all'),
        ),
      )
      .map(([role]) => role)
      .sort();

    expect(canImpersonate).toEqual(['institute_admin', 'principal']);
  });
});

describe('canImpersonateInstituteRole', () => {
  const ROLE_NAMES = Object.keys(INSTITUTE_ROLE_RANK) as DefaultRole[];
  const role = (name: DefaultRole) => ({ name, abilities: DEFAULT_ROLE_ABILITIES[name] });

  it('should let the institute admin reach every role below it, but not another admin', () => {
    const reachable = ROLE_NAMES.filter((name) =>
      canImpersonateInstituteRole(role('institute_admin'), role(name)),
    ).sort();

    expect(reachable).toEqual(ROLE_NAMES.filter((name) => name !== 'institute_admin').sort());
  });

  it('should let the principal reach only teachers, students and parents', () => {
    const reachable = ROLE_NAMES.filter((name) =>
      canImpersonateInstituteRole(role('principal'), role(name)),
    ).sort();

    expect(reachable).toEqual([
      'activity_teacher',
      'class_teacher',
      'parent',
      'student',
      'subject_teacher',
    ]);
  });

  it('should keep a custom role away from a non-admin impersonator', () => {
    const custom = { name: 'lab_volunteer', abilities: [] };

    expect(canImpersonateInstituteRole(role('principal'), custom)).toBe(false);
    expect(canImpersonateInstituteRole(role('institute_admin'), custom)).toBe(true);
  });

  it('should refuse a target named like a student that grants manage:all', () => {
    const disguised = { name: 'student', abilities: [{ action: 'manage', subject: 'all' }] };

    expect(canImpersonateInstituteRole(role('principal'), disguised)).toBe(false);
    expect(canImpersonateInstituteRole(role('institute_admin'), disguised)).toBe(false);
  });
});

describe('canAssignStaffRole and canReplaceStaffRole', () => {
  const role = (name: DefaultRole): AssignableRole => ({
    name,
    isDefault: true,
    abilities: DEFAULT_ROLE_ABILITIES[name],
  });
  const custom = (name: string, abilities: AssignableRole['abilities'] = []): AssignableRole => ({
    name,
    isDefault: false,
    abilities,
  });
  const FULL_CONTROL = [{ action: 'manage', subject: 'all' }];

  it('should let a principal give the default roles below them and no other', () => {
    const given = [...new Set(Object.values(DefaultRoles))].filter((name) =>
      canAssignStaffRole(role('principal'), role(name)),
    );

    expect(given).not.toContain('institute_admin');
    expect(given).not.toContain('principal');
    expect(given).not.toContain('student');
    expect(given).not.toContain('parent');
    expect(given).toContain('vice_principal');
    expect(given).toContain('accountant');
    expect(given).toContain('support_staff');
    expect(given).toHaveLength(18);
  });

  it('should let nobody give a role of their own rank', () => {
    expect(canAssignStaffRole(role('institute_admin'), role('institute_admin'))).toBe(false);
    expect(canAssignStaffRole(role('vice_principal'), role('vice_principal'))).toBe(false);
    expect(canAssignStaffRole(role('class_teacher'), role('librarian'))).toBe(false);
  });

  it('should give student and parent to no staff member, whoever asks', () => {
    for (const name of ['student', 'parent'] as const) {
      expect(canAssignStaffRole(role('institute_admin'), role(name))).toBe(false);
      expect(canReplaceStaffRole(role('institute_admin'), role(name))).toBe(false);
    }
  });

  it('should let only full control give a custom role, whatever it is called', () => {
    for (const name of ['lab_volunteer', 'support_staff', 'student']) {
      expect(canAssignStaffRole(role('institute_admin'), custom(name))).toBe(true);
      expect(canAssignStaffRole(custom('owner', FULL_CONTROL), custom(name))).toBe(true);
      expect(canAssignStaffRole(role('principal'), custom(name))).toBe(false);
    }
  });

  it('should rank a custom role by its abilities, not by the name it carries', () => {
    expect(canAssignStaffRole(custom('institute_admin'), role('principal'))).toBe(false);
    expect(canAssignStaffRole(custom('principal'), role('vice_principal'))).toBe(false);
    expect(canAssignStaffRole(custom('owner', FULL_CONTROL), role('principal'))).toBe(true);
  });

  it('should refuse a default role this code does not know', () => {
    const unknown = { name: 'toString', isDefault: true, abilities: [] };

    expect(canAssignStaffRole(role('institute_admin'), unknown)).toBe(false);
  });

  it('should take a role away only from a member who ranks below', () => {
    expect(canReplaceStaffRole(role('institute_admin'), role('principal'))).toBe(true);
    expect(canReplaceStaffRole(role('principal'), role('librarian'))).toBe(true);
    expect(canReplaceStaffRole(role('principal'), role('principal'))).toBe(false);
    expect(canReplaceStaffRole(role('principal'), custom('lab_volunteer'))).toBe(false);
    expect(canReplaceStaffRole(role('institute_admin'), custom('lab_volunteer'))).toBe(true);
  });

  it('should take full control away from nobody', () => {
    expect(canReplaceStaffRole(role('institute_admin'), role('institute_admin'))).toBe(false);
    expect(canReplaceStaffRole(role('institute_admin'), custom('owner', FULL_CONTROL))).toBe(false);
  });
});
