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
  academicYears,
  type DrizzleDB,
  guardianProfiles,
  impersonationSessions,
  memberships,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  sections,
  standards,
  studentAcademics,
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
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures.ts';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';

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
    specFile: import.meta.filename,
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
          keyVersion: userIdentifiers.keyVersion,
          valueHash: userIdentifiers.valueHash,
          valueMasked: userIdentifiers.valueMasked,
          valuePlain: userIdentifiers.valuePlain,
          isVerified: userIdentifiers.isVerified,
          verifiedBy: userIdentifiers.verifiedBy,
          createdBy: userIdentifiers.createdBy,
          updatedBy: userIdentifiers.updatedBy,
          issuingAuthority: userIdentifiers.issuingAuthority,
          validFrom: userIdentifiers.validFrom,
          validTo: userIdentifiers.validTo,
          deletedAt: userIdentifiers.deletedAt,
          deletedBy: userIdentifiers.deletedBy,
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
      expect(row.keyVersion).toBe(1);
      const crypto = result.app.get(IdentityCryptoService, { strict: false });
      const binding = {
        tenantId: a.tenantId,
        userId: child.userId,
        type: 'AADHAAR',
        keyVersion: 1,
      };
      const sealed = row.valueEncrypted;
      expect(crypto.decrypt(sealed, binding)).toBe(AADHAAR);
      const elsewhere = { ...binding, userId: studentB.userId };
      expect(() => crypto.decrypt(sealed, elsewhere)).toThrow();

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
      const sealed = rows[0].valueEncrypted;
      if (!sealed) throw new Error('nothing encrypted');
      const crypto = result.app.get(IdentityCryptoService, { strict: false });
      const binding = {
        tenantId: a.tenantId,
        userId: free.userId,
        type: 'PAN',
        keyVersion: 1,
      };
      expect(crypto.decrypt(sealed, binding)).toBe('FGHIJ5678K');
      expect(() => crypto.decrypt(sealed, { ...binding, type: 'AADHAAR' })).toThrow();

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

    it.each([
      ['AADHAAR', AADHAAR],
      ['PAN', 'LMNOP1234Q'],
      ['APAAR', '121212121212'],
    ])(
      'should clear a removed %s and keep the record of the removal',
      async (type, identityNumber) => {
        const inst = await createTestInstitute(result.db);
        const token = tokenOf(inst);
        const child = await student(inst);
        const second = await student(inst);
        const input = {
          type,
          identityNumber,
          issuingAuthority: 'Issuer',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
        };
        expect((await set(token, child.id, input)).errors).toBeUndefined();
        const [before] = await rowsOf(child.userId);
        const started = Date.now();
        expect((await remove(token, child.id, type)).data?.removeStudentIdentifier).toBe(true);
        const [after, ...more] = await rowsOf(child.userId);
        expect(more).toEqual([]);
        expect(after).toEqual({
          ...before,
          valueEncrypted: null,
          keyVersion: null,
          valueHash: null,
          valueMasked: null,
          valuePlain: null,
          deletedAt: after.deletedAt,
          deletedBy: inst.userId,
          version: before.version + 1,
        });
        expect(after).toMatchObject({
          type,
          issuingAuthority: 'Issuer',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
        });
        expect(after.deletedAt?.getTime()).toBeGreaterThanOrEqual(started);

        expect((await set(token, second.id, input)).errors).toBeUndefined();
        // Recorded again for the first student as well, as a row of its own.
        await remove(token, second.id, type);
        expect((await set(token, child.id, input)).errors).toBeUndefined();
        expect(await rowsOf(child.userId)).toContainEqual(after);
      },
    );

    it('should leave no number in a removed row when removals and recordings cross', async () => {
      const inst = await createTestInstitute(result.db);
      const token = tokenOf(inst);
      const child = await student(inst);
      await set(token, child.id);
      for (let round = 0; round < 5; round += 1) {
        await Promise.all([
          set(token, child.id),
          remove(token, child.id),
          set(token, child.id),
          remove(token, child.id),
        ]);
      }
      await set(token, child.id);
      const rows = await rowsOf(child.userId);
      const live = rows.filter(({ deletedAt }) => deletedAt === null);
      expect(live).toHaveLength(1);
      expect(live[0]).toMatchObject({ valueMasked: AADHAAR_MASK, keyVersion: 1 });
      const gone = rows.filter(({ deletedAt }) => deletedAt !== null);
      expect(gone.length).toBeGreaterThan(0);
      for (const { valueEncrypted, keyVersion, valueHash, valueMasked, valuePlain } of gone) {
        expect([valueEncrypted, keyVersion, valueHash, valueMasked, valuePlain]).toEqual([
          null,
          null,
          null,
          null,
          null,
        ]);
      }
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

    it.each<DefaultRole>(['admin_clerk', 'principal'])(
      'should let a %s see the masks',
      async (role) => {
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
      },
    );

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
        expect(codeOf(await set(token, child.id, input))).toBe(ErrorCode.IDENTIFIER_OWN_FAMILY);
        expect(codeOf(await remove(token, child.id, 'APAAR'))).toBe(
          ErrorCode.IDENTIFIER_OWN_FAMILY,
        );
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
      await set(adminToken, child.id, { type: 'PEN', identityNumber: 'PEN-KEPT' });
      const before = await rowsOf(child.userId);
      expect(codeOf(await set(token, child.id))).toBe(ErrorCode.IMPERSONATION_READ_ONLY);
      expect(codeOf(await remove(token, child.id, 'PEN'))).toBe(ErrorCode.IMPERSONATION_READ_ONLY);
      expect(await rowsOf(child.userId)).toEqual(before);
    });
  });

  describe('fields, rows and families', () => {
    type Rules = (typeof DEFAULT_ROLE_ABILITIES)[DefaultRole];
    const withRules = (inst: TestInstitute, rules: Rules) =>
      asAdmin(async (tx) => insertMember(tx, inst, await insertRole(tx, inst, rules)));

    /** A fresh institute with an active year, two sections and a student in each. */
    async function sections2() {
      const inst = await createTestInstitute(result.db);
      const [one, two] = [await student(inst), await student(inst)];
      const ids = await asAdmin(async (tx) => {
        const [year] = await tx
          .insert(academicYears)
          .values({
            tenantId: inst.tenantId,
            label: '2026-27',
            startDate: '2026-04-01',
            endDate: '2027-03-31',
            isActive: true,
            ...BY,
          })
          .returning({ id: academicYears.id });
        const [standard] = await tx
          .insert(standards)
          .values({
            tenantId: inst.tenantId,
            academicYearId: year.id,
            name: { en: 'Class 5' },
            numericOrder: 5,
            ...BY,
          })
          .returning({ id: standards.id });
        const made = await tx
          .insert(sections)
          .values(
            ['A', 'B'].map((name) => ({
              tenantId: inst.tenantId,
              standardId: standard.id,
              academicYearId: year.id,
              name: { en: name },
              ...BY,
            })),
          )
          .returning({ id: sections.id });
        await tx.insert(studentAcademics).values(
          [one, two].map((child, index) => ({
            tenantId: inst.tenantId,
            studentProfileId: child.id,
            academicYearId: year.id,
            standardId: standard.id,
            sectionId: made[index].id,
            ...BY,
          })),
        );
        return made.map(({ id }) => id);
      });
      const assign = (person: Member, sectionId: string) =>
        asAdmin((tx) =>
          tx
            .update(sections)
            .set({ classTeacherId: person.membershipId })
            .where(eq(sections.id, sectionId)),
        );
      return { inst, token: tokenOf(inst), one, two, sectionIds: ids, assign };
    }

    const typesOf = async (token: string, id: string) => {
      const res = await list(token, id);
      return res.data?.listStudentIdentifiers.map(({ type }) => type) ?? codeOf(res);
    };

    it.each<DefaultRole>(['nurse', 'receptionist'])(
      'should refuse every number to a %s, whose rule lists its fields',
      async (role) => {
        const child = await student(a);
        await set(adminToken, child.id, { type: 'PEN', identityNumber: 'PEN-1' });
        const person = await member(a, role);
        const res = await list(person.token, child.id);
        expect(codeOf(res)).toBe(ErrorCode.FORBIDDEN);
        expect(JSON.stringify(res)).not.toContain('PEN-1');
      },
    );

    it('should refuse writes to a role that updates students with listed fields only', async () => {
      const child = await student(a);
      await set(adminToken, child.id, { type: 'PEN', identityNumber: 'PEN-1' });
      const before = await rowsOf(child.userId);
      const READ: Rules = [{ action: 'read', subject: 'Student' }];
      const roles: Rules[] = [
        // Reads everything, updates names only.
        [...READ, { action: 'update', subject: 'Student', fields: ['firstName'] }],
        // Updates everything, reads names only.
        [
          { action: 'read', subject: 'Student', fields: ['id', 'firstName'] },
          { action: 'update', subject: 'Student' },
        ],
      ];
      for (const rules of roles) {
        const { token } = await withRules(a, rules);
        const input = { type: 'PEN', identityNumber: 'PEN-2' };
        expect(codeOf(await set(token, child.id, input))).toBe(ErrorCode.FORBIDDEN);
        expect(codeOf(await remove(token, child.id, 'PEN'))).toBe(ErrorCode.FORBIDDEN);
      }
      // Updates every field but Aadhaar and PAN, which it may read.
      const { token } = await withRules(a, [
        { action: 'manage', subject: 'Student' },
        { action: 'update', subject: 'Student', fields: ['aadhaar', 'pan'], inverted: true },
      ]);
      for (const [type, identityNumber] of [
        ['AADHAAR', AADHAAR_2],
        ['PAN', 'LKJHG1234F'],
      ]) {
        expect(codeOf(await set(token, child.id, { type, identityNumber }))).toBe(
          ErrorCode.FORBIDDEN,
        );
      }
      expect(await rowsOf(child.userId)).toEqual(before);
    });

    it.each<DefaultRole>(['institute_admin', 'principal', 'vice_principal', 'admin_clerk'])(
      'should let a %s, who updates students, record and remove',
      async (role) => {
        const staff = await member(a, role);
        const child = await student(a);
        const input = { type: 'PEN', identityNumber: 'PEN-1' };
        expect((await set(staff.token, child.id, input)).errors).toBeUndefined();
        expect((await remove(staff.token, child.id, 'PEN')).errors).toBeUndefined();
        const pan = await set(staff.token, child.id, {
          type: 'PAN',
          identityNumber: `${role.replace(/_/g, '').slice(0, 5)}4321R`,
        });
        expect(codeOf(pan)).toBe(role === 'vice_principal' ? ErrorCode.FORBIDDEN : undefined);
      },
    );

    it('should show a class teacher the numbers of the own section only, without Aadhaar', async () => {
      const { inst, token, one, two, sectionIds, assign } = await sections2();
      const teacher = await member(inst, 'class_teacher');
      await assign(teacher, sectionIds[0]);
      await set(token, one.id, { identityNumber: AADHAAR });
      for (const child of [one, two]) {
        await set(token, child.id, { type: 'PEN', identityNumber: 'PEN-1' });
      }
      expect(await typesOf(teacher.token, one.id)).toEqual(['PEN']);
      expect(await typesOf(teacher.token, two.id)).toBe(ErrorCode.STUDENT_NOT_FOUND);
    });

    it('should apply a field granted for one section only to the students of that section', async () => {
      const { inst, token, one, two, sectionIds, assign } = await sections2();
      const staff = await withRules(inst, [
        { action: 'manage', subject: 'Student' },
        { action: 'read', subject: 'Student', fields: ['aadhaar', 'pan'], inverted: true },
        {
          action: 'read',
          subject: 'Student',
          fields: ['aadhaar'],
          conditions: { sectionId: { $in: '$user.assignedSections' } },
        },
      ]);
      await assign(staff, sectionIds[0]);
      await set(token, one.id, { identityNumber: AADHAAR });
      await set(token, two.id, { identityNumber: AADHAAR_2 });
      expect(await typesOf(staff.token, one.id)).toEqual(['AADHAAR']);
      expect(await typesOf(staff.token, two.id)).toEqual([]);
      const before = await rowsOf(two.userId);
      expect(codeOf(await set(staff.token, two.id, { identityNumber: AADHAAR_2 }))).toBe(
        ErrorCode.FORBIDDEN,
      );
      expect(codeOf(await remove(staff.token, two.id))).toBe(ErrorCode.FORBIDDEN);
      expect(await rowsOf(two.userId)).toEqual(before);
      expect((await set(staff.token, one.id, { identityNumber: AADHAAR })).errors).toBeUndefined();
    });

    it('should refuse a write to a student outside the read rule of a role that may update any', async () => {
      const { inst, token, one, two, sectionIds, assign } = await sections2();
      const staff = await withRules(inst, [
        { action: 'update', subject: 'Student' },
        {
          action: 'read',
          subject: 'Student',
          conditions: { sectionId: { $in: '$user.assignedSections' } },
        },
      ]);
      await assign(staff, sectionIds[0]);
      const input = { type: 'PEN', identityNumber: 'PEN-1' };
      await set(token, two.id, input);
      const before = await rowsOf(two.userId);
      expect(codeOf(await set(staff.token, two.id, { ...input, identityNumber: 'X' }))).toBe(
        ErrorCode.STUDENT_NOT_FOUND,
      );
      expect(codeOf(await remove(staff.token, two.id, 'PEN'))).toBe(ErrorCode.STUDENT_NOT_FOUND);
      expect(await rowsOf(two.userId)).toEqual(before);
      expect((await set(staff.token, one.id, input)).errors).toBeUndefined();
    });

    it('should refuse the guardian or the student who acts as another member of staff', async () => {
      const STAFF = DEFAULT_ROLE_ABILITIES.admin_clerk;
      const child = await student(a, { role: STAFF });
      const guardian = await withRules(a, STAFF);
      await linkGuardian(a, guardian, child);
      await set(adminToken, child.id, { type: 'PEN', identityNumber: 'PEN-1' });
      const before = await rowsOf(child.userId);
      for (const person of [guardian, child]) {
        const sessionId = randomUUID();
        await asAdmin((tx) =>
          tx.insert(impersonationSessions).values({
            id: sessionId,
            impersonatorId: person.userId,
            impersonatorScope: 'institute',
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
          impersonatorId: person.userId,
          impersonationSessionId: sessionId,
        });
        const input = { type: 'PEN', identityNumber: 'PEN-2' };
        expect(codeOf(await set(token, child.id, input))).toBe(ErrorCode.IDENTIFIER_OWN_FAMILY);
        expect(codeOf(await remove(token, child.id, 'PEN'))).toBe(ErrorCode.IDENTIFIER_OWN_FAMILY);
        expect(await rowsOf(child.userId)).toEqual(before);
        // The session itself may write: it is full, not view-only.
        const stranger = await student(a);
        expect((await set(token, stranger.id, input)).errors).toBeUndefined();
      }
    });

    it('should let staff record again once they are no longer a guardian, not while access is closed', async () => {
      const STAFF = DEFAULT_ROLE_ABILITIES.admin_clerk;
      const input = { type: 'PEN', identityNumber: 'PEN-1' };
      const family = async () => {
        const child = await student(a);
        const guardian = await withRules(a, STAFF);
        await linkGuardian(a, guardian, child);
        expect(codeOf(await set(guardian.token, child.id, input))).toBe(
          ErrorCode.IDENTIFIER_OWN_FAMILY,
        );
        return { child, guardian };
      };
      const ended = { deletedAt: new Date(), deletedBy: SYSTEM_USER_ID };
      const closed = await family();
      await asAdmin((tx) =>
        tx
          .update(studentGuardianLinks)
          .set({
            isPrimaryContact: false,
            accessRevokedAt: new Date(),
            accessRevokedBy: SYSTEM_USER_ID,
          })
          .where(eq(studentGuardianLinks.studentProfileId, closed.child.id)),
      );
      expect(codeOf(await set(closed.guardian.token, closed.child.id, input))).toBe(
        ErrorCode.IDENTIFIER_OWN_FAMILY,
      );
      const unlinked = await family();
      await asAdmin((tx) =>
        tx
          .update(studentGuardianLinks)
          .set(ended)
          .where(eq(studentGuardianLinks.studentProfileId, unlinked.child.id)),
      );
      const left = await family();
      await asAdmin((tx) =>
        tx
          .update(guardianProfiles)
          .set(ended)
          .where(eq(guardianProfiles.userId, left.guardian.userId)),
      );
      for (const { child, guardian } of [unlinked, left]) {
        expect((await set(guardian.token, child.id, input)).errors).toBeUndefined();
      }
    });
  });

  describe('a deleted student', () => {
    const DELETE = /* GraphQL */ `mutation Delete($id: ID!) { deleteStudent(id: $id) }`;
    const RESTORE = /* GraphQL */ `mutation Restore($id: ID!) { restoreStudent(id: $id) }`;

    it('should keep the number taken until restored, removed and deleted again, naming nobody', async () => {
      const inst = await createTestInstitute(result.db);
      const token = tokenOf(inst);
      const gone = await student(inst);
      const next = await student(inst);
      await set(token, gone.id);
      expect((await send(token, DELETE, { id: gone.id })).errors).toBeUndefined();

      expect(codeOf(await list(token, gone.id))).toBe(ErrorCode.STUDENT_NOT_FOUND);
      expect(codeOf(await set(token, gone.id))).toBe(ErrorCode.STUDENT_NOT_FOUND);
      expect(codeOf(await remove(token, gone.id))).toBe(ErrorCode.STUDENT_NOT_FOUND);
      const taken = await set(token, next.id);
      expect(codeOf(taken)).toBe(ErrorCode.IDENTIFIER_ALREADY_USED);
      const body = JSON.stringify(taken);
      for (const secret of [gone.id, gone.userId, AADHAAR]) expect(body).not.toContain(secret);

      expect((await send(token, RESTORE, { id: gone.id })).errors).toBeUndefined();
      expect((await remove(token, gone.id)).errors).toBeUndefined();
      expect((await send(token, DELETE, { id: gone.id })).errors).toBeUndefined();
      expect((await set(token, next.id)).errors).toBeUndefined();
    });
  });

  describe('a sensitive number in a readable place', () => {
    it.each([
      [{ type: 'PEN', identityNumber: '2341 2341 2346' }],
      [{ type: 'VOTER_ID', identityNumber: 'ABCDE1234F' }],
      [{ type: 'PEN', identityNumber: 'PEN-1', issuingAuthority: 'Aadhaar 2341-2341-2346' }],
      [{ type: 'PEN', identityNumber: 'PEN-1', issuingAuthority: 'PAN ABCDE1234F' }],
    ])('should refuse %j', async (input) => {
      const child = await student(a);
      const res = await set(adminToken, child.id, input);
      expect(codeOf(res)).toBe(ErrorCode.IDENTIFIER_HOLDS_SENSITIVE);
      expect(await rowsOf(child.userId)).toEqual([]);
    });

    it('should refuse an APAAR that is an Aadhaar of the institute, and no other', async () => {
      const inst = await createTestInstitute(result.db);
      const token = tokenOf(inst);
      const holder = await student(inst);
      const other = await student(inst);
      const apaar = { type: 'APAAR', identityNumber: AADHAAR };
      // Looks like an Aadhaar, as one in ten real ones does, and is none here.
      expect((await set(token, other.id, apaar)).errors).toBeUndefined();
      await remove(token, other.id, 'APAAR');
      await set(token, holder.id);
      for (const child of [holder, other]) {
        const res = await set(token, child.id, apaar);
        expect(codeOf(res)).toBe(ErrorCode.IDENTIFIER_HOLDS_SENSITIVE);
        expect(JSON.stringify(res)).not.toContain(holder.id === child.id ? AADHAAR : holder.id);
      }
      // Another institute's Aadhaar is not compared, and a removed one no longer.
      const elsewhere = await student(a);
      expect((await set(adminToken, elsewhere.id, apaar)).errors).toBeUndefined();
      await remove(token, holder.id);
      expect((await set(token, other.id, apaar)).errors).toBeUndefined();
    });

    it('should refuse an Aadhaar that is an APAAR of the institute, whoever holds it', async () => {
      const inst = await createTestInstitute(result.db);
      const token = tokenOf(inst);
      const holder = await student(inst);
      const other = await student(inst);
      await set(token, holder.id, { type: 'APAAR', identityNumber: AADHAAR });
      for (const child of [holder, other]) {
        const res = await set(token, child.id);
        expect(codeOf(res)).toBe(ErrorCode.IDENTIFIER_HOLDS_SENSITIVE);
        expect(JSON.stringify(res)).not.toContain(AADHAAR);
      }
      expect((await rowsOf(holder.userId)).map(({ type }) => type)).toEqual(['APAAR']);
      expect(await rowsOf(other.userId)).toEqual([]);
      // Neither the same last digits, another type, another institute nor a removed APAAR.
      const end = await student(inst);
      await set(token, end.id, { type: 'APAAR', identityNumber: '100000002346' });
      await set(token, end.id, { type: 'PEN', identityNumber: '100000002346' });
      const elsewhere = await createTestInstitute(result.db);
      const away = await student(elsewhere);
      expect((await set(tokenOf(elsewhere), away.id)).errors).toBeUndefined();
      await remove(token, holder.id, 'APAAR');
      expect((await set(token, other.id)).errors).toBeUndefined();
    });

    it('should let one of an APAAR and an Aadhaar with the same digits pass when sent at once', async () => {
      const inst = await createTestInstitute(result.db);
      const token = tokenOf(inst);
      for (let round = 0; round < 8; round++) {
        const one = await student(inst);
        const two = await student(inst);
        const answers = await Promise.all([
          set(token, one.id, { type: 'APAAR', identityNumber: AADHAAR }),
          set(token, two.id),
        ]);
        expect(answers.map(codeOf).sort()).toEqual([
          ErrorCode.IDENTIFIER_HOLDS_SENSITIVE,
          undefined,
        ]);
        const stored = [...(await rowsOf(one.userId)), ...(await rowsOf(two.userId))];
        expect(stored).toHaveLength(1);
        await (stored[0].type === 'APAAR' ? remove(token, one.id, 'APAAR') : remove(token, two.id));
      }
    });

    it('should send no readable Aadhaar to the database', async () => {
      const child = await student(a);
      await set(adminToken, child.id, { type: 'APAAR', identityNumber: '100000007058' });
      const query = vi.spyOn(pg.Client.prototype, 'query');
      const res = await set(adminToken, child.id, { identityNumber: AADHAAR_2 });
      const sent = JSON.stringify(query.mock.calls);
      query.mockRestore();
      expect(res.errors).toBeUndefined();
      expect(sent).toContain('7058');
      expect(sent).not.toContain(AADHAAR_2);
      await remove(adminToken, child.id);
    });

    it('should not tell a caller without the Aadhaar field whether a number is recorded', async () => {
      const inst = await createTestInstitute(result.db);
      const staff = await member(inst, 'vice_principal');
      const holder = await student(inst);
      await set(tokenOf(inst), holder.id);
      const other = await student(inst);
      const res = await set(staff.token, other.id, { type: 'APAAR', identityNumber: AADHAAR });
      expect(res.errors).toBeUndefined();
    });
  });

  it('should keep the dates and the issuer that a replacement leaves out, and clear them with null', async () => {
    const child = await student(a);
    const input = { type: 'PEN', identityNumber: 'PEN-1' };
    await set(adminToken, child.id, {
      ...input,
      issuingAuthority: 'Board',
      validFrom: '2026-01-01',
      validTo: '2026-12-31',
    });
    const kept = await set(adminToken, child.id, { ...input, identityNumber: 'PEN-2' });
    expect(kept.data?.setStudentIdentifier).toMatchObject({
      displayValue: 'PEN-2',
      issuingAuthority: 'Board',
      validFrom: '2026-01-01',
      validTo: '2026-12-31',
    });
    // Checked against the stored end.
    const reversed = await set(adminToken, child.id, { ...input, validFrom: '2027-01-01' });
    expect(codeOf(reversed)).toBe(ErrorCode.INVALID_DATE_RANGE);
    const cleared = await set(adminToken, child.id, {
      ...input,
      issuingAuthority: null,
      validTo: null,
    });
    expect(cleared.data?.setStudentIdentifier).toMatchObject({
      issuingAuthority: null,
      validFrom: '2026-01-01',
      validTo: null,
    });
  });

  it('should name the student in the audit events, and keep the values of a database failure out', async () => {
    const emit = vi.spyOn(result.app.get(AuditEmitter), 'emit');
    const inst = await createTestInstitute(result.db);
    const token = tokenOf(inst);
    const child = await student(inst);
    const events = () =>
      emit.mock.calls
        .map(([payload]) => payload)
        .filter(({ tenantId }) => tenantId === inst.tenantId);
    await set(token, child.id, { issuingAuthority: 'Issuer 4711' });
    await remove(token, child.id);
    const crypto = result.app.get(IdentityCryptoService, { strict: false });
    // Too long for the column: PostgreSQL itself refuses the row.
    const broken = vi.spyOn(crypto, 'fingerprint').mockReturnValue('q'.repeat(65));
    const failed = await set(token, child.id, { issuingAuthority: 'Issuer 4711' });
    broken.mockRestore();
    expect(failed.errors).toHaveLength(1);

    await vi.waitFor(() => expect(events()).toHaveLength(3));
    expect(
      events().map(({ action, actionType, entityType, entityId }) => ({
        action,
        actionType,
        entityType,
        entityId,
      })),
    ).toEqual([
      {
        action: 'setStudentIdentifier',
        actionType: 'UPDATE',
        entityType: 'Student',
        entityId: child.id,
      },
      {
        action: 'removeStudentIdentifier',
        actionType: 'DELETE',
        entityType: 'Student',
        entityId: child.id,
      },
      {
        action: 'setStudentIdentifier',
        actionType: 'UPDATE',
        entityType: 'Student',
        entityId: null,
      },
    ]);
    const error = JSON.stringify(events()[2].metadata);
    expect(error).toContain('Failed query: insert into');
    // Drizzle puts no parameter values in the error, so there is nothing to hide.
    expect(error).not.toContain('params:');
    for (const text of [JSON.stringify(events()), JSON.stringify(failed)]) {
      for (const secret of [AADHAAR, 'Issuer 4711', 'q'.repeat(65), AADHAAR_MASK]) {
        expect(text).not.toContain(secret);
      }
    }
    emit.mockRestore();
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
