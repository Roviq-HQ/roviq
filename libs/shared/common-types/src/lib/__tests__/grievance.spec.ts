import { createMongoAbility } from '@casl/ability';
import { describe, expect, it } from 'vitest';
import { type AppAbility, DEFAULT_ROLE_ABILITIES, type DefaultRole } from '../common-types.ts';
import { grievanceContactSchema } from '../grievance.ts';

const ROLES = Object.keys(DEFAULT_ROLE_ABILITIES) as DefaultRole[];
/** The roles that read every grievance of the institute and answer them. */
const HANDLERS: readonly DefaultRole[] = ['institute_admin', 'principal'];
const ACTIONS = ['read', 'update', 'create', 'delete', 'manage'] as const;

const abilityOf = (role: DefaultRole) =>
  createMongoAbility<AppAbility>(DEFAULT_ROLE_ABILITIES[role]);

describe('Grievance default abilities', () => {
  it.each(HANDLERS)('should let %s read and answer grievances', (role) => {
    const ability = abilityOf(role);
    expect(ability.can('read', 'Grievance')).toBe(true);
    expect(ability.can('update', 'Grievance')).toBe(true);
  });

  // A parent, a student or a teacher sees only what they raised themselves: those operations
  // take the member from the token and need no ability, so no rule here may open the list.
  it.each(ROLES.filter((role) => !HANDLERS.includes(role)))(
    'should give %s no ability on grievances',
    (role) => {
      const ability = abilityOf(role);
      for (const action of ACTIONS) {
        expect(ability.can(action, 'Grievance'), `${role} ${action}`).toBe(false);
      }
    },
  );

  it('should hold no conditional Grievance rule: a condition would need a row-scoped operation', () => {
    const conditional = ROLES.flatMap((role) =>
      DEFAULT_ROLE_ABILITIES[role]
        .filter((rule) => rule.subject === 'Grievance' && rule.conditions !== undefined)
        .map(() => role),
    );
    expect(conditional).toEqual([]);
  });
});

describe('grievanceContactSchema', () => {
  it('should keep a contact with a name and one way to reach the person', () => {
    expect(
      grievanceContactSchema.parse({
        name: '  Asha Verma ',
        email: 'office@example.in',
        phone: '',
      }),
    ).toEqual({ name: 'Asha Verma', email: 'office@example.in', phone: null });
    expect(
      grievanceContactSchema.parse({ name: 'Asha Verma', email: null, phone: '+91 98765 43210' }),
    ).toEqual({ name: 'Asha Verma', email: null, phone: '+91 98765 43210' });
  });

  it.each([
    ['no way to reach the person', { name: 'Asha Verma', email: null, phone: null }],
    ['both blank', { name: 'Asha Verma', email: ' ', phone: '' }],
    ['a one-letter name', { name: 'A', email: 'office@example.in', phone: null }],
    ['a name over 120 characters', { name: 'A'.repeat(121), email: 'a@example.in', phone: null }],
    ['a malformed e-mail', { name: 'Asha Verma', email: 'office@', phone: null }],
    ['letters in the phone', { name: 'Asha Verma', email: null, phone: 'call me' }],
    ['a three-digit phone', { name: 'Asha Verma', email: null, phone: '100' }],
    ['a missing name', { email: 'office@example.in', phone: null }],
  ])('should refuse %s', (_label, contact) => {
    expect(grievanceContactSchema.safeParse(contact).success).toBe(false);
  });
});
