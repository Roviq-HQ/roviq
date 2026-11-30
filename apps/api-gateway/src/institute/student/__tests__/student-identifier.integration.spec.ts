/**
 * ROV-272: staff record a student's identity numbers; Aadhaar and PAN are stored encrypted and
 * only a mask leaves the server.
 */
import { createHash, randomUUID } from 'node:crypto';
import { AuditEmitter } from '@roviq/audit';
import {
  AcademicStatus,
  AdmissionType,
  DEFAULT_ROLE_ABILITIES,
  type DefaultRole,
  ErrorCode,
  SocialCategory,
} from '@roviq/common-types';
import { IdentityCryptoService } from '@roviq/crypto';
import {
  type DrizzleDB,
  guardianProfiles,
  impersonationSessions,
  memberships,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  studentGuardianLinks,
  studentProfiles,
  tenantUserProfiles,
  userIdentifiers,
  userProfiles,
  users,
  withAdmin,
} from '@roviq/database';
import {
  createImpersonationToken,
  createInstituteToken,
  createIntegrationApp,
  createPlatformToken,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests';
import { AppModule } from '../../../app/app.module';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const AADHAAR = '234123412346';
const AADHAAR_2 = '999941057058';
const AADHAAR_MASK = 'XXXX-XXXX-2346';

const FIELDS =
  'id type displayValue isSensitive isVerified issuingAuthority validFrom validTo updatedAt';
const LIST = /* GraphQL */ `
  query List($id: ID!) { listStudentIdentifiers(studentProfileId: $id) { ${FIELDS} } }
`;
const SET = /* GraphQL */ `
  mutation Set($input: SetStudentIdentifierInput!) { setStudentIdentifier(input: $input) { ${FIELDS} } }
`;
const REMOVE = /* GraphQL */ `
  mutation Remove($id: ID!, $type: UserIdentifierType!) {
    removeStudentIdentifier(studentProfileId: $id, type: $type)
  }
`;

interface Identifier {
  id: string;
  type: string;
  displayValue: string | null;
  isSensitive: boolean;
  isVerified: boolean;
  issuingAuthority: string | null;
  validFrom: string | null;
  validTo: string | null;
  updatedAt: string;
}
interface Member {
  userId: string;
  membershipId: string;
  roleId: string;
  token: string;
}
interface Student extends Member {
  id: string;
}

describe('student identity numbers (ROV-272)', () => {
  let result: IntegrationAppResult;
  let a: TestInstitute;
  let b: TestInstitute;
  let adminToken: string;
  let adminTokenB: string;
  let vicePrincipal: Member;
  let studentB: Student;

  const request = foreignIdRequests({
    httpServer: () => result.httpServer,
    foreignIds: () => [studentB.id],
    callerTokens: () => [adminToken],
    specFile: __filename,
  });
  const send = <T>(token: string, query: string, variables?: Record<string, unknown>) =>
    request<T>({ query, variables, token });
  const list = (token: string, id: string) =>
    send<{ listStudentIdentifiers: Identifier[] }>(token, LIST, { id });
  const set = (token: string, studentProfileId: string, input: Record<string, unknown> = {}) =>
    send<{ setStudentIdentifier: Identifier }>(token, SET, {
      input: { studentProfileId, type: 'AADHAAR', identityNumber: AADHAAR, ...input },
    });
  const remove = (token: string, id: string, type = 'AADHAAR') =>
    send<{ removeStudentIdentifier: boolean }>(token, REMOVE, { id, type });
  const codeOf = (res: { errors?: { extensions?: { code?: unknown } }[] }) =>
    res.errors?.[0]?.extensions?.code;
  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx('test:student-identifier'), fn);

  const tokenOf = (inst: TestInstitute) =>
    createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });

  async function insertRole(
    tx: DrizzleDB,
    inst: TestInstitute,
    abilities: (typeof DEFAULT_ROLE_ABILITIES)[DefaultRole],
  ) {
    const [role] = await tx
      .insert(roles)
      .values({
        tenantId: inst.tenantId,
        name: { en: `Identifier ${randomUUID().slice(0, 8)}` },
        abilities,
        ...BY,
      })
      .returning({ id: roles.id });
    return role.id;
  }

  async function insertMember(
    tx: DrizzleDB,
    inst: TestInstitute,
    roleId: string,
    existingUserId?: string,
  ): Promise<Member> {
    const name = `ident_${randomUUID().slice(0, 12)}`;
    let userId = existingUserId;
    if (!userId) {
      const [user] = await tx
        .insert(users)
        .values({ email: `${name}@test.local`, username: name, passwordHash: 'not-a-hash', ...BY })
        .returning({ id: users.id });
      userId = user.id;
      await tx.insert(userProfiles).values({ userId, firstName: { en: name }, ...BY });
    }
    const [membership] = await tx
      .insert(memberships)
      .values({ userId, roleId, tenantId: inst.tenantId, abilities: [], ...BY })
      .returning({ id: memberships.id });
    await tx
      .insert(tenantUserProfiles)
      .values({ userId, tenantId: inst.tenantId, firstName: { en: name }, ...BY });
    return {
      userId,
      membershipId: membership.id,
      roleId,
      token: createInstituteToken({
        sub: userId,
        tenantId: inst.tenantId,
        membershipId: membership.id,
        roleId,
      }),
    };
  }

  const member = (inst: TestInstitute, role: DefaultRole) =>
    asAdmin(async (tx) =>
      insertMember(tx, inst, await insertRole(tx, inst, DEFAULT_ROLE_ABILITIES[role])),
    );

  const student = (
    inst: TestInstitute,
    options: {
      role?: (typeof DEFAULT_ROLE_ABILITIES)[DefaultRole];
      userId?: string;
    } = {},
  ): Promise<Student> =>
    asAdmin(async (tx) => {
      const roleId = await insertRole(tx, inst, options.role ?? DEFAULT_ROLE_ABILITIES.student);
      const person = await insertMember(tx, inst, roleId, options.userId);
      const [profile] = await tx
        .insert(studentProfiles)
        .values({
          tenantId: inst.tenantId,
          userId: person.userId,
          membershipId: person.membershipId,
          admissionNumber: `ADM-${randomUUID().slice(0, 8)}`,
          admissionDate: '2026-04-01',
          admissionType: AdmissionType.NEW,
          academicStatus: AcademicStatus.ENROLLED,
          socialCategory: SocialCategory.GENERAL,
          ...BY,
        })
        .returning({ id: studentProfiles.id });
      return { ...person, id: profile.id };
    });

  const linkGuardian = (inst: TestInstitute, guardian: Member, child: Student) =>
    asAdmin(async (tx) => {
      const [profile] = await tx
        .insert(guardianProfiles)
        .values({
          tenantId: inst.tenantId,
          userId: guardian.userId,
          membershipId: guardian.membershipId,
          ...BY,
        })
        .returning({ id: guardianProfiles.id });
      await tx.insert(studentGuardianLinks).values({
        tenantId: inst.tenantId,
        studentProfileId: child.id,
        guardianProfileId: profile.id,
        relationship: 'MOTHER',
        isPrimaryContact: true,
        ...BY,
      });
    });

  const rowsOf = (userId: string) =>
    asAdmin((tx) =>
      tx
        .select({
          id: userIdentifiers.id,
          tenantId: userIdentifiers.tenantId,
          type: userIdentifiers.type,
          valueEncrypted: userIdentifiers.valueEncrypted,
          valueHash: userIdentifiers.valueHash,
          valueMasked: userIdentifiers.valueMasked,
          valuePlain: userIdentifiers.valuePlain,
          isVerified: userIdentifiers.isVerified,
          verifiedBy: userIdentifiers.verifiedBy,
          createdBy: userIdentifiers.createdBy,
          updatedBy: userIdentifiers.updatedBy,
          deletedAt: userIdentifiers.deletedAt,
          version: userIdentifiers.version,
        })
        .from(userIdentifiers)
        .where(eq(userIdentifiers.userId, userId))
        .orderBy(asc(userIdentifiers.createdAt), asc(userIdentifiers.id)),
    );

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    a = await createTestInstitute(result.db);
    b = await createTestInstitute(result.db);
    adminToken = tokenOf(a);
    adminTokenB = tokenOf(b);
    vicePrincipal = await member(a, 'vice_principal');
    studentB = await student(b);
  });
  afterAll(async () => {
    await result?.close();
  });

  describe('storing and reading', () => {
    it('ROV-173 compliance #2: should store Aadhaar encrypted and return the mask only', async () => {
      const child = await student(a);
      const res = await set(adminToken, child.id, {
        identityNumber: '2341 2341 2346',
        issuingAuthority: ' UIDAI ',
      });
      expect(res.errors).toBeUndefined();
      expect(res.data?.setStudentIdentifier).toMatchObject({
        type: 'AADHAAR',
        displayValue: AADHAAR_MASK,
        isSensitive: true,
        isVerified: false,
        issuingAuthority: 'UIDAI',
        validFrom: null,
        validTo: null,
      });
      const [row, ...more] = await rowsOf(child.userId);
      expect(more).toEqual([]);
      expect(row).toMatchObject({
        tenantId: a.tenantId,
        valuePlain: null,
        valueMasked: AADHAAR_MASK,
        createdBy: a.userId,
        deletedAt: null,
      });
      expect(row.valueHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.valueHash).not.toBe(createHash('sha256').update(AADHAAR).digest('hex'));
      if (!row.valueEncrypted) throw new Error('nothing encrypted');
      expect(row.valueEncrypted.toString('latin1')).not.toContain(AADHAAR);
      expect(
        result.app.get(IdentityCryptoService, { strict: false }).decrypt(row.valueEncrypted),
      ).toBe(AADHAAR);

      const read = await list(adminToken, child.id);
      expect(read.data?.listStudentIdentifiers.map(({ displayValue }) => displayValue)).toEqual([
        AADHAAR_MASK,
      ]);
      for (const body of [JSON.stringify(res), JSON.stringify(read)]) {
        expect(body).not.toContain(AADHAAR);
        expect(body).not.toContain('23412341');
        expect(body).not.toContain(row.valueHash);
      }
      // Free for the other tests of this institute.
      await remove(adminToken, child.id);
    });

    it('should expose no field with the stored value, the fingerprint or an owner', async () => {
      const res = await send<{
        output: { fields: { name: string }[] };
        types: { types: { name: string; inputFields: { name: string }[] | null }[] };
      }>(
        adminToken,
        `{ output: __type(name: "StudentIdentifierModel") { fields { name } }
           types: __schema { types { name inputFields { name } } } }`,
      );
      expect(res.data?.output.fields.map(({ name }) => name).sort()).toEqual(
        [
          'id',
          'type',
          'displayValue',
          'isSensitive',
          'isVerified',
          'issuingAuthority',
          'validFrom',
          'validTo',
          'updatedAt',
        ].sort(),
      );
      const inputs = res.data?.types.types.flatMap((type) => type.inputFields ?? []) ?? [];
      expect(inputs.map(({ name }) => name)).toContain('identityNumber');
      for (const name of ['valueEncrypted', 'valueHash', 'valuePlain', 'valueMasked']) {
        expect(inputs.map((field) => field.name)).not.toContain(name);
      }
    });

    it('should replace a number in place and make it unverified again', async () => {
      const child = await student(a);
      await set(adminToken, child.id, { identityNumber: AADHAAR_2 });
      const [first] = await rowsOf(child.userId);
      await asAdmin((tx) =>
        tx
          .update(userIdentifiers)
          .set({ isVerified: true, verifiedAt: new Date(), verifiedBy: a.userId })
          .where(eq(userIdentifiers.id, first.id)),
      );
      const res = await set(adminToken, child.id, { identityNumber: '349876543211' });
      expect(codeOf(res)).toBe(ErrorCode.IDENTIFIER_CHECKSUM_INVALID);
      expect((await rowsOf(child.userId))[0].isVerified).toBe(true);

      const free = await student(a);
      await set(adminToken, free.id, { type: 'PAN', identityNumber: 'abcde1234f' });
      const pan = await set(adminToken, free.id, { type: 'PAN', identityNumber: 'FGHIJ5678K' });
      expect(pan.data?.setStudentIdentifier.displayValue).toBe('XXXXXX678K');
      const rows = await rowsOf(free.userId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ version: 2, isVerified: false, verifiedBy: null });

      // The verified one, replaced by the same number again.
      await set(adminToken, child.id, { identityNumber: AADHAAR_2 });
      expect((await rowsOf(child.userId))[0]).toMatchObject({
        id: first.id,
        isVerified: false,
        verifiedBy: null,
      });
      await remove(adminToken, child.id);
    });

    it('should add a number again after it was removed, leaving the removed row as it was', async () => {
      const child = await student(a);
      await set(adminToken, child.id, { type: 'PEN', identityNumber: 'PEN-OLD' });
      await remove(adminToken, child.id, 'PEN');
      const [removed] = await rowsOf(child.userId);
      await set(adminToken, child.id, { type: 'PEN', identityNumber: 'PEN-NEW' });
      const read = await list(adminToken, child.id);
      expect(read.data?.listStudentIdentifiers.map(({ displayValue }) => displayValue)).toEqual([
        'PEN-NEW',
      ]);
      const rows = await rowsOf(child.userId);
      expect(rows).toHaveLength(2);
      expect(rows).toContainEqual(removed);
    });

    it('should remove a number and take it again for another student', async () => {
      const child = await student(a);
      await set(adminToken, child.id, { type: 'PAN', identityNumber: 'QWERT1234Y' });
      const removed = await remove(adminToken, child.id, 'PAN');
      expect(removed.data?.removeStudentIdentifier).toBe(true);
      expect((await list(adminToken, child.id)).data?.listStudentIdentifiers).toEqual([]);
      const again = await remove(adminToken, child.id, 'PAN');
      expect(codeOf(again)).toBe(ErrorCode.IDENTIFIER_NOT_FOUND);
      const other = await student(a);
      const taken = await set(adminToken, other.id, { type: 'PAN', identityNumber: 'QWERT1234Y' });
      expect(taken.errors).toBeUndefined();
    });

    it('should keep a plain type readable, with its dates', async () => {
      const child = await student(a);
      const res = await set(adminToken, child.id, {
        type: 'APAAR',
        identityNumber: '1234-5678-9012',
        validFrom: '2026-01-01',
        validTo: '2026-12-31',
      });
      expect(res.data?.setStudentIdentifier).toMatchObject({
        displayValue: '123456789012',
        isSensitive: false,
        validFrom: '2026-01-01',
        validTo: '2026-12-31',
      });
      const reversed = await set(adminToken, child.id, {
        type: 'PEN',
        identityNumber: 'PEN1',
        validFrom: '2026-12-31',
        validTo: '2026-01-01',
      });
      expect(codeOf(reversed)).toBe(ErrorCode.INVALID_DATE_RANGE);
      expect(await rowsOf(child.userId)).toHaveLength(1);
    });

    it.each([
      ['AADHAAR', '123412341234', ErrorCode.IDENTIFIER_INVALID],
      ['AADHAAR', '234123412345', ErrorCode.IDENTIFIER_CHECKSUM_INVALID],
      ['PAN', 'ABCDE12345', ErrorCode.IDENTIFIER_INVALID],
      ['APAAR', '12345', ErrorCode.IDENTIFIER_INVALID],
      ['VOTER_ID', '   ', ErrorCode.IDENTIFIER_INVALID],
      ['VOTER_ID', 'A\u0000B', ErrorCode.IDENTIFIER_INVALID],
    ])('should refuse %s %j', async (type, identityNumber, code) => {
      const child = await student(a);
      const res = await set(adminToken, child.id, { type, identityNumber });
      expect(codeOf(res)).toBe(code);
      expect(await rowsOf(child.userId)).toEqual([]);
    });
  });

  describe('one number, one person, in one institute', () => {
    it('should refuse the same Aadhaar for a second student without naming the first', async () => {
      const inst = await createTestInstitute(result.db);
      const token = tokenOf(inst);
      const first = await student(inst);
      const second = await student(inst);
      expect((await set(token, first.id)).errors).toBeUndefined();
      const res = await set(token, second.id);
      expect(codeOf(res)).toBe(ErrorCode.IDENTIFIER_ALREADY_USED);
      const body = JSON.stringify(res);
      for (const secret of [first.id, first.userId, AADHAAR]) expect(body).not.toContain(secret);
      expect(await rowsOf(second.userId)).toEqual([]);

      // The other institute is not told, and its fingerprint of the same number differs.
      const elsewhere = await student(b);
      expect((await set(adminTokenB, elsewhere.id)).errors).toBeUndefined();
      const [here] = await rowsOf(first.userId);
      const [there] = await rowsOf(elsewhere.userId);
      expect(there.valueHash).toMatch(/^[0-9a-f]{64}$/);
      expect(there.valueHash).not.toBe(here.valueHash);
    });

    it('should let one of many parallel requests take a number, and one row per student', async () => {
      const inst = await createTestInstitute(result.db);
      const token = tokenOf(inst);
      const children = await Promise.all([student(inst), student(inst), student(inst)]);
      const answers = await Promise.all(children.map((child) => set(token, child.id)));
      expect(answers.map(codeOf).sort()).toEqual([
        ErrorCode.IDENTIFIER_ALREADY_USED,
        ErrorCode.IDENTIFIER_ALREADY_USED,
        undefined,
      ]);

      const child = await student(inst);
      const numbers = ['100000000001', '100000000002', '100000000003', '100000000004'];
      const parallel = await Promise.all(
        numbers.map((identityNumber) => set(token, child.id, { type: 'APAAR', identityNumber })),
      );
      expect(parallel.map(codeOf)).toEqual([undefined, undefined, undefined, undefined]);
      const rows = await rowsOf(child.userId);
      expect(rows).toHaveLength(1);
      expect(rows[0].version).toBe(4);
    });
  });

  describe('institutes', () => {
    it("should refuse another institute's student on every operation, writing nothing", async () => {
      await set(adminTokenB, studentB.id, { type: 'APAAR', identityNumber: '555555555555' });
      const before = await rowsOf(studentB.userId);
      expect(codeOf(await list(adminToken, studentB.id))).toBe(ErrorCode.STUDENT_NOT_FOUND);
      expect(codeOf(await set(adminToken, studentB.id))).toBe(ErrorCode.STUDENT_NOT_FOUND);
      expect(codeOf(await remove(adminToken, studentB.id, 'APAAR'))).toBe(
        ErrorCode.STUDENT_NOT_FOUND,
      );
      expect(await rowsOf(studentB.userId)).toEqual(before);
    });

    it('should keep the numbers of one person apart in two institutes', async () => {
      const inA = await student(a);
      const inB = await student(b, { userId: inA.userId });
      await set(adminToken, inA.id, { type: 'PEN', identityNumber: 'PEN-A' });
      await set(adminTokenB, inB.id, { type: 'PEN', identityNumber: 'PEN-B' });
      const values = async (token: string, id: string) =>
        (await list(token, id)).data?.listStudentIdentifiers.map(
          ({ displayValue }) => displayValue,
        );
      expect(await values(adminToken, inA.id)).toEqual(['PEN-A']);
      expect(await values(adminTokenB, inB.id)).toEqual(['PEN-B']);
      await remove(adminTokenB, inB.id, 'PEN');
      expect(await values(adminToken, inA.id)).toEqual(['PEN-A']);
    });
  });

  describe('who may', () => {
    it('should hide and refuse Aadhaar and PAN for a role without their fields, and allow APAAR', async () => {
      const child = await student(a);
      await set(adminToken, child.id, { identityNumber: AADHAAR });
      await set(adminToken, child.id, { type: 'PAN', identityNumber: 'ZXCVB1234N' });
      const before = await rowsOf(child.userId);
      for (const [type, identityNumber] of [
        ['AADHAAR', AADHAAR_2],
        ['PAN', 'MNBVC1234X'],
      ]) {
        expect(codeOf(await set(vicePrincipal.token, child.id, { type, identityNumber }))).toBe(
          ErrorCode.FORBIDDEN,
        );
        expect(codeOf(await remove(vicePrincipal.token, child.id, type))).toBe(ErrorCode.FORBIDDEN);
      }
      expect(await rowsOf(child.userId)).toEqual(before);
      const apaar = await set(vicePrincipal.token, child.id, {
        type: 'APAAR',
        identityNumber: '123456789012',
      });
      expect(apaar.errors).toBeUndefined();
      const read = await list(vicePrincipal.token, child.id);
      expect(read.data?.listStudentIdentifiers.map(({ type }) => type)).toEqual(['APAAR']);
      expect(JSON.stringify(read)).not.toContain('2346');
      await remove(adminToken, child.id);
    });

    it.each<DefaultRole>([
      'admin_clerk',
      'principal',
    ])('should let a %s see the masks', async (role) => {
      const staff = await member(a, role);
      const child = await student(a);
      await set(adminToken, child.id, {
        type: 'PAN',
        identityNumber: `${role === 'principal' ? 'PRINC' : 'CLERK'}1234P`,
      });
      const read = await list(staff.token, child.id);
      expect(read.data?.listStudentIdentifiers.map(({ displayValue }) => displayValue)).toEqual([
        'XXXXXX234P',
      ]);
    });

    it.each<DefaultRole>([
      'student',
      'parent',
      'class_teacher',
      'subject_teacher',
      'accountant',
      'librarian',
    ])('should refuse a %s to record or remove', async (role) => {
      const person = await member(a, role);
      const child = await student(a);
      expect(
        codeOf(
          await set(person.token, child.id, { type: 'APAAR', identityNumber: '123456789012' }),
        ),
      ).toBe(ErrorCode.FORBIDDEN);
      expect(codeOf(await remove(person.token, child.id, 'APAAR'))).toBe(ErrorCode.FORBIDDEN);
      expect(await rowsOf(child.userId)).toEqual([]);
    });

    it('should refuse the student and a guardian even with the ability of staff', async () => {
      const STAFF = DEFAULT_ROLE_ABILITIES.admin_clerk;
      const child = await student(a, { role: STAFF });
      const guardian = await asAdmin(async (tx) =>
        insertMember(tx, a, await insertRole(tx, a, STAFF)),
      );
      await linkGuardian(a, guardian, child);
      const stranger = await student(a);
      const input = { type: 'APAAR', identityNumber: '123456789012' };
      for (const token of [child.token, guardian.token]) {
        expect(codeOf(await set(token, child.id, input))).toBe(ErrorCode.FORBIDDEN);
        expect(codeOf(await remove(token, child.id, 'APAAR'))).toBe(ErrorCode.FORBIDDEN);
        // Their ability still covers another student.
        const other = await set(token, stranger.id, input);
        expect(other.errors).toBeUndefined();
      }
      expect(await rowsOf(child.userId)).toEqual([]);
    });

    it('should let a student and a linked parent read the own numbers only', async () => {
      const child = await student(a);
      const other = await student(a);
      const parent = await member(a, 'parent');
      await linkGuardian(a, parent, child);
      await set(adminToken, child.id, { type: 'APAAR', identityNumber: '123456789012' });
      for (const token of [child.token, parent.token]) {
        const read = await list(token, child.id);
        expect(read.data?.listStudentIdentifiers.map(({ displayValue }) => displayValue)).toEqual([
          '123456789012',
        ]);
        expect(codeOf(await list(token, other.id))).toBe(ErrorCode.STUDENT_NOT_FOUND);
      }
    });

    it('should refuse a token of another scope', async () => {
      const child = await student(a);
      const platform = createPlatformToken({
        sub: SEED_IDS.USER_ADMIN,
        membershipId: randomUUID(),
        roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
      });
      const owner = await createTestReseller(result.db);
      const reseller = createResellerToken({
        sub: owner.userId,
        resellerId: owner.resellerId,
        membershipId: owner.membershipId,
        roleId: owner.roleId,
      });
      for (const token of [platform, reseller]) {
        for (const res of [
          await list(token, child.id),
          await set(token, child.id),
          await remove(token, child.id),
        ]) {
          expect(res.data ?? null).toBeNull();
          expect(codeOf(res)).toBe(ErrorCode.FORBIDDEN);
        }
      }
      expect(await rowsOf(child.userId)).toEqual([]);
    });

    it('should write nothing in a view-only impersonation session', async () => {
      const child = await student(a);
      const sessionId = randomUUID();
      await asAdmin((tx) =>
        tx.insert(impersonationSessions).values({
          id: sessionId,
          impersonatorId: SEED_IDS.USER_ADMIN,
          impersonatorScope: 'platform',
          targetUserId: a.userId,
          targetTenantId: a.tenantId,
          reason: 'Identity number test session',
          expiresAt: new Date(Date.now() + 30 * 60 * 1000),
        }),
      );
      const token = createImpersonationToken({
        sub: a.userId,
        tenantId: a.tenantId,
        membershipId: a.membershipId,
        roleId: a.roleId,
        impersonatorId: SEED_IDS.USER_ADMIN,
        impersonationSessionId: sessionId,
        readOnly: true,
      });
      expect(codeOf(await set(token, child.id))).toBe(ErrorCode.IMPERSONATION_READ_ONLY);
      expect(await rowsOf(child.userId)).toEqual([]);
    });
  });

  it('should keep the number out of every audit event, also a refused one', async () => {
    const emit = vi.spyOn(result.app.get(AuditEmitter), 'emit');
    const inst = await createTestInstitute(result.db);
    const token = tokenOf(inst);
    const child = await student(inst);
    const second = await student(inst);
    const wrong = '234123412345';
    await set(token, child.id);
    await set(token, second.id);
    await set(token, child.id, { identityNumber: wrong });
    await set(token, randomUUID());
    await set(token, child.id, { type: 'APAAR', identityNumber: '777788889999' });

    const events = await vi.waitFor(() => {
      const found = emit.mock.calls
        .map(([payload]) => payload)
        .filter(
          ({ action, tenantId }) => action === 'setStudentIdentifier' && tenantId === inst.tenantId,
        );
      expect(found).toHaveLength(5);
      return found;
    });
    for (const event of events) {
      const row = JSON.stringify(event);
      for (const secret of [AADHAAR, wrong, '777788889999']) expect(row).not.toContain(secret);
      expect(row).toContain('[REDACTED]');
    }
    expect(
      events.filter(({ metadata }) => JSON.stringify(metadata).includes('"error"')),
    ).toHaveLength(3);
    emit.mockRestore();
  });
});
