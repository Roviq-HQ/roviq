/**
 * ROV-341: which role a staff member gets when added and later, who may give it, and the two
 * database rules on a changed role.
 */
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { hash } from '@node-rs/argon2';
import { AuditEmitter } from '@roviq/audit';
import { AbilityFactory } from '@roviq/casl';
import {
  type AbilityRule,
  DEFAULT_ROLE_ABILITIES,
  type DefaultRole,
  DefaultRoles,
  EmploymentType,
  ErrorCode,
} from '@roviq/common-types';
import {
  type DrizzleDB,
  memberships,
  mkAdminCtx,
  mkInstituteCtx,
  roles,
  SYSTEM_USER_ID,
  staffProfiles,
  tenantUserProfiles,
  userProfiles,
  users,
  withAdmin,
  withTenant,
} from '@roviq/database';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';
import { StaffRepository } from '../repositories/staff.repository.ts';

const ORIGIN = 'test:staff-role';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const ROLE_NAMES = [...new Set(Object.values(DefaultRoles))];
const STAFF_ROLE_NAMES = ROLE_NAMES.filter((name) => name !== 'student' && name !== 'parent');

const CREATE = /* GraphQL */ `
  mutation ($input: CreateStaffInput!) {
    createStaffMember(input: $input) {
      id
      membershipId
      role {
        id
        name
        isDefault
      }
    }
  }
`;
const CHANGE = /* GraphQL */ `
  mutation ($staffProfileId: ID!, $roleId: ID!) {
    changeStaffRole(staffProfileId: $staffProfileId, roleId: $roleId) {
      id
      role {
        id
      }
    }
  }
`;
const LOGIN = /* GraphQL */ `
  mutation ($u: String!, $p: String!) {
    instituteLogin(username: $u, password: $p) { accessToken refreshToken }
  }
`;
const REFRESH = /* GraphQL */ `
  mutation ($t: String!) { refreshToken(token: $t) { accessToken } }
`;
const ASSIGNABLE = /* GraphQL */ `
  query ($staffProfileId: ID) {
    assignableStaffRoles(staffProfileId: $staffProfileId) {
      id
    }
  }
`;

interface Person {
  userId: string;
  membershipId: string;
  staffProfileId: string;
  token: string;
}

interface Institute {
  base: TestInstitute;
  adminToken: string;
  roleIds: Record<DefaultRole, string>;
  customRoleId: string;
}

describe('the role of a staff member (ROV-341)', () => {
  let app: IntegrationAppResult;
  let a: Institute;
  let b: Institute;
  let principal: Person;
  let personOfB: Person;

  const request = foreignIdRequests({
    httpServer: () => app.httpServer,
    foreignIds: () => [b, personOfB],
    specFile: import.meta.filename,
  });

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), fn);

  const send = (query: string, variables: Record<string, unknown>, token: string) =>
    request<Record<string, unknown>>({ query, variables, token });

  const addRole = async (
    tenantId: string,
    name: string,
    isDefault: boolean,
    abilities: AbilityRule[],
    isSystem = false,
  ) => {
    const [role] = await asAdmin((tx) =>
      tx
        .insert(roles)
        .values({
          name: { en: name },
          scope: 'institute',
          tenantId,
          abilities,
          isDefault,
          isSystem,
          ...BY,
        })
        .returning({ id: roles.id }),
    );
    return role.id;
  };

  const setUp = async (): Promise<Institute> => {
    const base = await createTestInstitute(app.db);
    const roleIds = Object.fromEntries(
      await Promise.all(
        ROLE_NAMES.map(async (name) => [
          name,
          await addRole(base.tenantId, name, true, DEFAULT_ROLE_ABILITIES[name]),
        ]),
      ),
    ) as Record<DefaultRole, string>;
    return {
      base,
      roleIds,
      customRoleId: await addRole(base.tenantId, `Custom ${randomUUID().slice(0, 8)}`, false, [
        { action: 'read', subject: 'Student' },
      ]),
      adminToken: createInstituteToken({
        sub: base.userId,
        tenantId: base.tenantId,
        membershipId: base.membershipId,
        roleId: base.roleId,
      }),
    };
  };

  const addPerson = (inst: Institute, roleId: string): Promise<Person> =>
    asAdmin(async (tx) => {
      const { tenantId } = inst.base;
      const suffix = randomUUID().slice(0, 8);
      const [user] = await tx
        .insert(users)
        .values({
          email: `staff_role_${suffix}@test.local`,
          username: `staff_role_${suffix}`,
          passwordHash: 'not-a-real-hash',
          ...BY,
        })
        .returning({ id: users.id });
      const name = { firstName: { en: 'Meera' } };
      await tx.insert(userProfiles).values({ userId: user.id, ...name, ...BY });
      await tx.insert(tenantUserProfiles).values({ tenantId, userId: user.id, ...name, ...BY });
      const [membership] = await tx
        .insert(memberships)
        .values({ userId: user.id, roleId, tenantId, abilities: [], ...BY })
        .returning({ id: memberships.id });
      const [profile] = await tx
        .insert(staffProfiles)
        .values({
          tenantId,
          userId: user.id,
          membershipId: membership.id,
          employeeId: `EMP-${suffix}`,
          dateOfJoining: '2026-06-01',
          ...BY,
        })
        .returning({ id: staffProfiles.id });
      return {
        userId: user.id,
        membershipId: membership.id,
        staffProfileId: profile.id,
        token: createInstituteToken({
          sub: user.id,
          tenantId,
          membershipId: membership.id,
          roleId,
        }),
      };
    });

  const giveSignIn = async (person: Person) => {
    const password = 'Staff-Role-Pass-9';
    const [user] = await asAdmin(async (tx) =>
      tx
        .update(users)
        .set({ passwordHash: await hash(password) })
        .where(eq(users.id, person.userId))
        .returning({ username: users.username }),
    );
    return { username: user.username, password };
  };

  const roleOf = async (membershipId: string) => {
    const [row] = await asAdmin((tx) =>
      tx
        .select({ roleId: memberships.roleId })
        .from(memberships)
        .where(eq(memberships.id, membershipId)),
    );
    return row?.roleId;
  };

  const snapshot = () =>
    asAdmin(async (tx) => {
      const tenants = [a.base.tenantId, b.base.tenantId];
      return {
        memberships: await tx
          .select({
            id: memberships.id,
            roleId: memberships.roleId,
            updatedAt: memberships.updatedAt,
          })
          .from(memberships)
          .where(inArray(memberships.tenantId, tenants))
          .orderBy(memberships.id),
        staff: await tx
          .select({ id: staffProfiles.id })
          .from(staffProfiles)
          .where(inArray(staffProfiles.tenantId, tenants))
          .orderBy(staffProfiles.id),
        accounts: await tx
          .select({ id: users.id })
          .from(users)
          .where(inArray(users.originTenantId, tenants))
          .orderBy(users.id),
      };
    });

  const refused = async (
    query: string,
    variables: Record<string, unknown>,
    token: string,
    code: string,
  ) => {
    const before = await snapshot();
    const res = await send(query, variables, token);
    expect(res.errors?.[0]?.extensions?.code).toBe(code);
    expect(await snapshot()).toEqual(before);
  };

  const newStaff = (roleId: string) => ({
    input: { firstName: { en: 'Kiran' }, roleId, email: `k.${randomUUID()}@test.local` },
  });

  const assignable = async (token: string, staffProfileId?: string) => {
    const res = await send(ASSIGNABLE, { staffProfileId }, token);
    expect(res.errors).toBeUndefined();
    assert(res.data);
    return (res.data.assignableStaffRoles as { id: string }[]).map((role) => role.id);
  };

  beforeAll(async () => {
    app = await createIntegrationApp({ modules: [AppModule] });
    a = await setUp();
    b = await setUp();
    principal = await addPerson(a, a.roleIds.principal);
    personOfB = await addPerson(b, b.roleIds.librarian);
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('adding', () => {
    it.each(STAFF_ROLE_NAMES.filter((name) => name !== 'institute_admin'))(
      'an institute admin adds a staff member as %s',
      async (name) => {
        const res = await send(CREATE, newStaff(a.roleIds[name]), a.adminToken);

        expect(res.errors).toBeUndefined();
        const created = res.data?.createStaffMember as { membershipId: string; role: unknown };
        expect(created.role).toEqual({ id: a.roleIds[name], name: { en: name }, isDefault: true });
        expect(await roleOf(created.membershipId)).toBe(a.roleIds[name]);
      },
    );

    it('a caller with full control gives a custom role', async () => {
      const res = await send(CREATE, newStaff(a.customRoleId), a.adminToken);

      expect(res.errors).toBeUndefined();
    });

    it.each([
      ['institute_admin', () => a.roleIds.institute_admin],
      ['principal', () => a.roleIds.principal],
      ['a custom role', () => a.customRoleId],
      ['student', () => a.roleIds.student],
      ['parent', () => a.roleIds.parent],
    ])('a principal may not give %s, and no account is made', (_name, roleId) =>
      refused(CREATE, newStaff(roleId()), principal.token, ErrorCode.ROLE_NOT_ASSIGNABLE),
    );

    it.each(['institute_admin', 'student', 'parent'] as const)(
      'an institute admin may not give %s',
      (name) =>
        refused(CREATE, newStaff(a.roleIds[name]), a.adminToken, ErrorCode.ROLE_NOT_ASSIGNABLE),
    );

    it('a role of another institute is not found', () =>
      refused(CREATE, newStaff(b.roleIds.librarian), a.adminToken, ErrorCode.ROLE_NOT_FOUND));

    it('a deleted role is not found', async () => {
      const id = await addRole(a.base.tenantId, `Gone ${randomUUID()}`, false, []);
      await asAdmin((tx) =>
        tx
          .update(roles)
          .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
          .where(eq(roles.id, id)),
      );

      await refused(CREATE, newStaff(id), a.adminToken, ErrorCode.ROLE_NOT_FOUND);
    });

    it('a role without create Staff is refused', async () => {
      const clerk = await addPerson(a, a.roleIds.academic_coordinator);

      await refused(CREATE, newStaff(a.roleIds.librarian), clerk.token, ErrorCode.FORBIDDEN);
    });

    it('a caller whose role was lowered after their token was issued gives by the role held now', async () => {
      const deputy = await addPerson(a, a.roleIds.vice_principal);
      await asAdmin((tx) =>
        tx
          .update(memberships)
          .set({ roleId: a.roleIds.support_staff })
          .where(eq(memberships.id, deputy.membershipId)),
      );

      await refused(
        CREATE,
        newStaff(a.roleIds.librarian),
        deputy.token,
        ErrorCode.ROLE_NOT_ASSIGNABLE,
      );
    });

    it('the role bots hold is not offered and is not found', async () => {
      const botRoleId = await addRole(a.base.tenantId, 'Bot', false, [], true);

      expect(await assignable(a.adminToken)).not.toContain(botRoleId);
      await refused(CREATE, newStaff(botRoleId), a.adminToken, ErrorCode.ROLE_NOT_FOUND);
    });

    it.each([
      ['suspended', { status: 'SUSPENDED' as const }],
      ['ended', { deletedAt: new Date(), deletedBy: SYSTEM_USER_ID }],
    ])('a caller whose membership is %s is refused', async (_name, change) => {
      const deputy = await addPerson(a, a.roleIds.vice_principal);
      await asAdmin((tx) =>
        tx.update(memberships).set(change).where(eq(memberships.id, deputy.membershipId)),
      );

      await refused(CREATE, newStaff(a.roleIds.librarian), deputy.token, ErrorCode.FORBIDDEN);
    });

    // The service checks the same rule first; a role that changes in between meets this one.
    it.each([
      ['role_not_assignable', () => a.roleIds.principal],
      ['role_not_found', () => b.roleIds.librarian],
    ])('the write itself answers %s and leaves no row', async (kind, roleId) => {
      const person = await addPerson(a, a.roleIds.librarian);
      const before = await snapshot();

      const created = await app.app.get(StaffRepository).create({
        tenantId: a.base.tenantId,
        userId: person.userId,
        roleId: roleId(),
        actorId: principal.userId,
        actorMembershipId: principal.membershipId,
        employeeId: null,
        tenantProfile: { firstName: { en: 'Meera' } },
        staff: {
          designation: null,
          department: null,
          dateOfJoining: '2026-06-01',
          employmentType: EmploymentType.REGULAR,
          specialization: null,
          socialCategory: null,
        },
      });

      expect(created).toEqual({ kind });
      expect(await snapshot()).toEqual(before);
    });
  });

  describe('changing', () => {
    let librarian: Person;
    let doomedRoleId: string;

    beforeEach(async () => {
      librarian = await addPerson(a, a.roleIds.librarian);
    });

    it('a principal makes a librarian an accountant; the next refresh carries the new role', async () => {
      const { username, password } = await giveSignIn(librarian);
      const signedIn = await gqlRequest<{ instituteLogin: { refreshToken: string } }>(
        app.httpServer,
        { query: LOGIN, variables: { u: username, p: password } },
      );
      assert(signedIn.data);
      const res = await send(
        CHANGE,
        { staffProfileId: librarian.staffProfileId, roleId: a.roleIds.accountant },
        principal.token,
      );

      expect(res.data).toEqual({
        changeStaffRole: { id: librarian.staffProfileId, role: { id: a.roleIds.accountant } },
      });
      expect(await roleOf(librarian.membershipId)).toBe(a.roleIds.accountant);
      const refreshed = await gqlRequest<{ refreshToken: { accessToken: string } }>(
        app.httpServer,
        { query: REFRESH, variables: { t: signedIn.data.instituteLogin.refreshToken } },
      );
      assert(refreshed.data);
      const claims = JSON.parse(
        Buffer.from(refreshed.data.refreshToken.accessToken.split('.')[1], 'base64url').toString(),
      );
      expect(claims).toMatchObject({
        membershipId: librarian.membershipId,
        roleId: a.roleIds.accountant,
      });
      const ability = await app.app.get(AbilityFactory).createForUser({
        userId: claims.sub,
        scope: claims.scope,
        tenantId: claims.tenantId,
        membershipId: claims.membershipId,
        roleId: claims.roleId,
      });
      expect(ability.can('manage', 'Fee')).toBe(true);
      expect(ability.can('manage', 'LibraryTransaction')).toBe(false);
    });

    it('is audited with the old and the new role', async () => {
      const emit = vi.spyOn(app.app.get(AuditEmitter), 'emit');

      await send(
        CHANGE,
        { staffProfileId: librarian.staffProfileId, roleId: a.roleIds.nurse },
        principal.token,
      );

      expect(emit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'changeStaffRole',
          entityType: 'Staff',
          entityId: librarian.staffProfileId,
          changes: {
            role: {
              old: { id: a.roleIds.librarian, name: { en: 'librarian' } },
              new: { id: a.roleIds.nurse, name: { en: 'nurse' } },
            },
          },
        }),
      );
      emit.mockRestore();
    });

    it.each([
      ['institute_admin', () => a.roleIds.institute_admin, ErrorCode.ROLE_NOT_ASSIGNABLE],
      ['principal', () => a.roleIds.principal, ErrorCode.ROLE_NOT_ASSIGNABLE],
      ['a custom role', () => a.customRoleId, ErrorCode.ROLE_NOT_ASSIGNABLE],
      ['student', () => a.roleIds.student, ErrorCode.ROLE_NOT_ASSIGNABLE],
      ['parent', () => a.roleIds.parent, ErrorCode.ROLE_NOT_ASSIGNABLE],
      ['a role of another institute', () => b.roleIds.nurse, ErrorCode.ROLE_NOT_FOUND],
    ] as const)('a principal may not change it to %s', (_name, roleId, code) =>
      refused(
        CHANGE,
        { staffProfileId: librarian.staffProfileId, roleId: roleId() },
        principal.token,
        code,
      ),
    );

    it('a staff member of another institute is not found', () =>
      refused(
        CHANGE,
        { staffProfileId: personOfB.staffProfileId, roleId: a.roleIds.nurse },
        a.adminToken,
        ErrorCode.STAFF_NOT_FOUND,
      ));

    it('a principal may not change another principal, an admin or a holder of a custom role', async () => {
      for (const roleId of [a.roleIds.principal, a.roleIds.institute_admin, a.customRoleId]) {
        const person = await addPerson(a, roleId);
        await refused(
          CHANGE,
          { staffProfileId: person.staffProfileId, roleId: a.roleIds.nurse },
          principal.token,
          ErrorCode.MEMBER_ROLE_PROTECTED,
        );
      }
    });

    it('nobody changes a member with full control, an institute admin included', async () => {
      const otherAdmin = await addPerson(a, a.roleIds.institute_admin);

      await refused(
        CHANGE,
        { staffProfileId: otherAdmin.staffProfileId, roleId: a.roleIds.nurse },
        a.adminToken,
        ErrorCode.MEMBER_ROLE_PROTECTED,
      );
    });

    it('an institute admin changes a holder of a custom role', async () => {
      const person = await addPerson(a, a.customRoleId);

      const res = await send(
        CHANGE,
        { staffProfileId: person.staffProfileId, roleId: a.roleIds.nurse },
        a.adminToken,
      );

      expect(res.errors).toBeUndefined();
      expect(await roleOf(person.membershipId)).toBe(a.roleIds.nurse);
    });

    it.each([
      [
        'the caller is being lowered',
        (deputy: Person) => (tx: DrizzleDB) =>
          tx
            .update(memberships)
            .set({ roleId: a.roleIds.support_staff })
            .where(eq(memberships.id, deputy.membershipId)),
        ErrorCode.MEMBER_ROLE_PROTECTED,
      ],
      [
        'the new role is being deleted',
        () => (tx: DrizzleDB) =>
          tx
            .update(roles)
            .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
            .where(eq(roles.id, doomedRoleId)),
        ErrorCode.ROLE_NOT_FOUND,
      ],
    ])('waits while %s, then decides on the new state', async (_name, change, code) => {
      doomedRoleId = await addRole(a.base.tenantId, `Doomed ${randomUUID()}`, false, []);
      const deputy = await addPerson(a, a.roleIds.vice_principal);
      const token = code === ErrorCode.ROLE_NOT_FOUND ? a.adminToken : deputy.token;
      const roleId = code === ErrorCode.ROLE_NOT_FOUND ? doomedRoleId : a.roleIds.nurse;
      let answer: ReturnType<typeof send> | undefined;
      let settled = false;

      await asAdmin(async (tx) => {
        await change(deputy)(tx);
        answer = send(CHANGE, { staffProfileId: librarian.staffProfileId, roleId }, token);
        void answer.finally(() => {
          settled = true;
        });
        await setTimeout(1_500);
        expect(settled).toBe(false);
      });

      expect((await answer)?.errors?.[0]?.extensions?.code).toBe(code);
      expect(await roleOf(librarian.membershipId)).toBe(a.roleIds.librarian);
    });

    it('nobody changes their own role', async () => {
      await refused(
        CHANGE,
        { staffProfileId: principal.staffProfileId, roleId: a.roleIds.nurse },
        principal.token,
        ErrorCode.CANNOT_CHANGE_OWN_ROLE,
      );
      const admin = await addPerson(a, a.roleIds.institute_admin);
      await refused(
        CHANGE,
        { staffProfileId: admin.staffProfileId, roleId: a.roleIds.nurse },
        admin.token,
        ErrorCode.CANNOT_CHANGE_OWN_ROLE,
      );
    });

    it('a role without update Staff is refused', async () => {
      const coordinator = await addPerson(a, a.roleIds.academic_coordinator);

      await refused(
        CHANGE,
        { staffProfileId: librarian.staffProfileId, roleId: a.roleIds.nurse },
        coordinator.token,
        ErrorCode.FORBIDDEN,
      );
    });

    it('a role the person has an older membership with is refused with its own code', async () => {
      await asAdmin((tx) =>
        tx.insert(memberships).values({
          userId: librarian.userId,
          roleId: a.roleIds.nurse,
          tenantId: a.base.tenantId,
          abilities: [],
          deletedAt: new Date(),
          deletedBy: SYSTEM_USER_ID,
          ...BY,
        }),
      );

      await refused(
        CHANGE,
        { staffProfileId: librarian.staffProfileId, roleId: a.roleIds.nurse },
        a.adminToken,
        ErrorCode.MEMBER_ALREADY_HAS_ROLE,
      );
    });
  });

  describe('the roles a caller may give', () => {
    it('an institute admin sees every staff role below their own, and the custom ones', async () => {
      const ids = await assignable(a.adminToken);

      const expected = STAFF_ROLE_NAMES.filter((name) => name !== 'institute_admin').map(
        (name) => a.roleIds[name],
      );
      expect(ids).toEqual(expect.arrayContaining([...expected, a.customRoleId]));
      for (const id of [a.roleIds.institute_admin, a.roleIds.student, a.roleIds.parent]) {
        expect(ids).not.toContain(id);
      }
      expect(ids.filter((id) => Object.values(b.roleIds).includes(id))).toEqual([]);
    });

    it('a principal sees neither principal, institute_admin nor a custom role', async () => {
      const ids = await assignable(principal.token);

      expect(ids).toHaveLength(18);
      for (const id of [a.roleIds.principal, a.roleIds.institute_admin, a.customRoleId]) {
        expect(ids).not.toContain(id);
      }
    });

    it('is empty for a role that reads staff without adding or changing them', async () => {
      const coordinator = await addPerson(a, a.roleIds.academic_coordinator);

      expect(await assignable(coordinator.token)).toEqual([]);
    });

    it('for one staff member, is empty when the caller may not change that member', async () => {
      const deputy = await addPerson(a, a.roleIds.vice_principal);

      expect(await assignable(principal.token, deputy.staffProfileId)).toHaveLength(18);
      expect(await assignable(deputy.token, principal.staffProfileId)).toEqual([]);
      expect(await assignable(principal.token, principal.staffProfileId)).toEqual([]);
    });

    it('refuses a staff member of another institute', () =>
      refused(
        ASSIGNABLE,
        { staffProfileId: personOfB.staffProfileId },
        a.adminToken,
        ErrorCode.STAFF_NOT_FOUND,
      ));
  });

  describe('as the institute database role', () => {
    const setRole = (inst: Institute, membershipId: string, roleId: string) =>
      withTenant(app.db, mkInstituteCtx(inst.base.tenantId, ORIGIN), (tx) =>
        tx.update(memberships).set({ roleId }).where(eq(memberships.id, membershipId)),
      );

    it('PostgreSQL refuses to take full control from the last member who has it', async () => {
      const c = await setUp();

      await expect(setRole(c, c.base.membershipId, c.roleIds.nurse)).rejects.toMatchObject({
        cause: { constraint: 'memberships_keep_full_control_role' },
      });

      await addPerson(c, c.roleIds.institute_admin);
      await setRole(c, c.base.membershipId, c.roleIds.nurse);
      expect(await roleOf(c.base.membershipId)).toBe(c.roleIds.nurse);
    });

    it('PostgreSQL refuses the student and parent roles for a staff member', async () => {
      const person = await addPerson(a, a.roleIds.librarian);

      for (const roleId of [a.roleIds.student, a.roleIds.parent]) {
        await expect(setRole(a, person.membershipId, roleId)).rejects.toMatchObject({
          cause: { constraint: 'memberships_staff_member_role' },
        });
      }
      assert.equal(await roleOf(person.membershipId), a.roleIds.librarian);
    });
  });
});
