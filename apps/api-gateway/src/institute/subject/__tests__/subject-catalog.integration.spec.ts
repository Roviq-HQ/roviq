/**
 * ROV-193: a class gets subjects of its institute's board catalog, all chosen ones or none, and a
 * subject the institute has already is linked instead of copied.
 */
import assert from 'node:assert';
import { setTimeout } from 'node:timers/promises';
import { AuditEmitter } from '@roviq/audit';
import { AffiliationStatus, type BoardType, ErrorCode } from '@roviq/common-types';
import {
  academicYears,
  type DrizzleDB,
  instituteAffiliations,
  mkAdminCtx,
  SYSTEM_USER_ID,
  standardSubjects,
  standards,
  subjects,
  withAdmin,
} from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import {
  cleanupTestTeacher,
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  createTestTeacher,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';

const ORIGIN = 'test:subject-catalog';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

const CATALOG = /* GraphQL */ `
  query SubjectCatalog($standardId: ID!) {
    subjectCatalog(standardId: $standardId) {
      boards
      catalogBoards
      subjects {
        key
        name
        boardCode
        theoryMarks
        status
        existing {
          name
          type
          isMandatory
          theoryMarks
        }
      }
    }
  }
`;
const IMPORT = /* GraphQL */ `
  mutation ImportCatalogSubjects($input: ImportCatalogSubjectsInput!) {
    importCatalogSubjects(input: $input) {
      created {
        id
        name
        boardCode
        theoryMarks
        practicalMarks
        internalMarks
        isElective
        electiveGroup
      }
      linked {
        id
      }
      alreadyInClass
    }
  }
`;

interface Catalog {
  boards: string[];
  catalogBoards: string[];
  subjects: { key: string; name: string; status: string; existing: object | null }[];
}
interface Imported {
  created: { id: string; name: string }[];
  linked: { id: string }[];
  alreadyInClass: number;
}

describe('subject catalog (integration)', () => {
  let app: IntegrationAppResult;
  let a: TestInstitute;
  let b: TestInstitute;
  let tokenA: string;
  let tokenB: string;
  let standardOfB: string;
  let level = 100;

  const request = foreignIdRequests({
    httpServer: () => app.httpServer,
    foreignIds: () => [b, standardOfB],
    callerTokens: () => [tokenA],
    specFile: import.meta.filename,
  });

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), fn);

  const tokenOf = (member: { userId: string; membershipId: string; roleId: string }, inst = a) =>
    createInstituteToken({
      sub: member.userId,
      tenantId: inst.tenantId,
      membershipId: member.membershipId,
      roleId: member.roleId,
    });

  const addYear = async (inst: TestInstitute, start: number) => {
    const [year] = await asAdmin((tx) =>
      tx
        .insert(academicYears)
        .values({
          tenantId: inst.tenantId,
          label: `${start}-${String(start + 1).slice(2)}`,
          startDate: `${start}-04-01`,
          endDate: `${start + 1}-03-31`,
          isActive: false,
          ...BY,
        })
        .returning({ id: academicYears.id }),
    );
    return year.id;
  };

  /** A class of its own year, because a year has one class of a level. */
  let yearStart = 2025;
  const addClass = async (numericOrder: number, inst = a) => {
    const academicYearId = await addYear(inst, yearStart++);
    const [standard] = await asAdmin((tx) =>
      tx
        .insert(standards)
        .values({
          tenantId: inst.tenantId,
          academicYearId,
          name: { en: `Class ${numericOrder} ${level++}` },
          numericOrder,
          ...BY,
        })
        .returning({ id: standards.id }),
    );
    return standard.id;
  };

  const affiliate = (
    board: BoardType,
    inst = a,
    affiliationStatus: AffiliationStatus = AffiliationStatus.REGULAR,
  ) =>
    asAdmin((tx) =>
      tx
        .insert(instituteAffiliations)
        .values({ tenantId: inst.tenantId, board, affiliationStatus, ...BY }),
    );

  const clear = (tenantIds: string[]) =>
    asAdmin(async (tx) => {
      const gone = { deletedAt: new Date(), deletedBy: SYSTEM_USER_ID };
      await tx
        .update(subjects)
        .set(gone)
        .where(and(inArray(subjects.tenantId, tenantIds), isNull(subjects.deletedAt)));
      await tx
        .update(standardSubjects)
        .set(gone)
        .where(
          and(inArray(standardSubjects.tenantId, tenantIds), isNull(standardSubjects.deletedAt)),
        );
      await tx
        .update(instituteAffiliations)
        .set(gone)
        .where(
          and(
            inArray(instituteAffiliations.tenantId, tenantIds),
            isNull(instituteAffiliations.deletedAt),
          ),
        );
    });

  const stored = () =>
    asAdmin(async (tx) => {
      const tenants = [a.tenantId, b.tenantId];
      return {
        subjects: await tx
          .select({ id: subjects.id, name: subjects.name, tenantId: subjects.tenantId })
          .from(subjects)
          .where(and(inArray(subjects.tenantId, tenants), isNull(subjects.deletedAt)))
          .orderBy(subjects.id),
        links: await tx
          .select({
            subjectId: standardSubjects.subjectId,
            standardId: standardSubjects.standardId,
          })
          .from(standardSubjects)
          .where(
            and(inArray(standardSubjects.tenantId, tenants), isNull(standardSubjects.deletedAt)),
          )
          .orderBy(standardSubjects.id),
      };
    });

  const addSubject = async (name: string, boardCode: string | null, standardId?: string) => {
    const [row] = await asAdmin((tx) =>
      tx
        .insert(subjects)
        .values({ tenantId: a.tenantId, name, boardCode, theoryMarks: 55, ...BY })
        .returning({ id: subjects.id }),
    );
    if (standardId) {
      await asAdmin((tx) =>
        tx
          .insert(standardSubjects)
          .values({ tenantId: a.tenantId, subjectId: row.id, standardId, ...BY }),
      );
    }
    return row.id;
  };

  const catalogOf = (standardId: string, token = tokenA) =>
    request<{ subjectCatalog: Catalog }>({ query: CATALOG, variables: { standardId }, token });

  const importInto = (standardId: string, keys: string[], token = tokenA) =>
    request<{ importCatalogSubjects: Imported }>({
      query: IMPORT,
      variables: { input: { standardId, keys } },
      token,
    });

  async function imported(standardId: string, keys: string[]): Promise<Imported> {
    const res = await importInto(standardId, keys);
    expect(res.errors).toBeUndefined();
    assert(res.data);
    return res.data.importCatalogSubjects;
  }

  async function refused(standardId: string, keys: string[], code: string, token = tokenA) {
    const before = await stored();
    const emit = vi.spyOn(app.app.get(EventBusService), 'emit');
    const res = await importInto(standardId, keys, token);
    expect(res.errors?.[0]?.extensions?.code).toBe(code);
    expect(emit).not.toHaveBeenCalled();
    emit.mockRestore();
    expect(await stored()).toEqual(before);
  }

  beforeAll(async () => {
    app = await createIntegrationApp({ modules: [AppModule] });
    a = await createTestInstitute(app.db);
    b = await createTestInstitute(app.db);
    tokenA = tokenOf(a);
    tokenB = tokenOf(b, b);
    standardOfB = await addClass(11, b);
  });

  beforeEach(async () => {
    await clear([a.tenantId, b.tenantId]);
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('subjectCatalog', () => {
    it("shows the institute's own board and the class level, and what each subject stands for", async () => {
      await affiliate('CBSE');
      const classId = await addClass(11);
      await addSubject('Bhautiki', '042');
      await addSubject('chemistry', null, classId);

      const res = await catalogOf(classId);

      expect(res.errors).toBeUndefined();
      assert(res.data);
      const { boards, catalogBoards, subjects: list } = res.data.subjectCatalog;
      expect([boards, catalogBoards]).toEqual([['CBSE'], ['CBSE']]);
      const byKey = Object.fromEntries(list.map((subject) => [subject.key, subject]));
      expect(byKey['CBSE:Physics']).toMatchObject({
        boardCode: '042',
        theoryMarks: 70,
        status: 'IN_INSTITUTE',
        existing: { name: 'Bhautiki', type: 'ACADEMIC', isMandatory: false, theoryMarks: 55 },
      });
      expect(byKey['CBSE:Chemistry']).toMatchObject({
        status: 'IN_CLASS',
        existing: { name: 'chemistry', type: 'ACADEMIC', isMandatory: false, theoryMarks: 55 },
      });
      expect(byKey['CBSE:Biology']).toMatchObject({ status: 'NEW', existing: null });
      expect(list.some((subject) => subject.name === 'Social Science')).toBe(false);
    });

    it('lists both boards of an institute, and leaves out a revoked affiliation', async () => {
      await affiliate('CBSE');
      await affiliate('BSEH', a, AffiliationStatus.REVOKED);
      const classId = await addClass(10);
      const one = await catalogOf(classId);
      await asAdmin((tx) =>
        tx
          .update(instituteAffiliations)
          .set({ affiliationStatus: AffiliationStatus.PROVISIONAL })
          .where(eq(instituteAffiliations.tenantId, a.tenantId)),
      );
      const two = await catalogOf(classId);

      expect(one.data?.subjectCatalog.boards).toEqual(['CBSE']);
      expect(two.data?.subjectCatalog.boards).toEqual(['CBSE', 'BSEH']);
    });

    it.each<[string, BoardType[], number, object]>([
      ['no board', [], 10, { boards: [], catalogBoards: [] }],
      ['a board without a catalog', ['ICSE'], 10, { boards: ['ICSE'], catalogBoards: [] }],
      ['a level no catalog covers', ['CBSE'], 5, { boards: ['CBSE'], catalogBoards: ['CBSE'] }],
    ])('is empty with %s', async (_what, boards, classLevel, expected) => {
      for (const board of boards) await affiliate(board);

      const res = await catalogOf(await addClass(classLevel));

      expect(res.data?.subjectCatalog).toEqual({ ...expected, subjects: [] });
    });

    it('does not read the board of another institute', async () => {
      await affiliate('RBSE', b);
      const res = await catalogOf(await addClass(10));
      expect(res.data?.subjectCatalog.boards).toEqual([]);
    });
  });

  describe('importCatalogSubjects', () => {
    it('creates the chosen subjects with the marks of the catalog, in the class', async () => {
      await affiliate('CBSE');
      const classId = await addClass(10);
      const emit = vi.spyOn(app.app.get(EventBusService), 'emit');

      const result = await imported(classId, ['CBSE:Science', 'CBSE:Mathematics Basic']);

      expect(result.created).toEqual([
        expect.objectContaining({
          name: 'Science',
          boardCode: '086',
          theoryMarks: 60,
          practicalMarks: 20,
          internalMarks: 20,
          isElective: false,
        }),
        expect.objectContaining({ isElective: true, electiveGroup: 'Mathematics level' }),
      ]);
      expect(result).toMatchObject({ linked: [], alreadyInClass: 0 });
      const ids = result.created.map((subject) => subject.id);
      expect((await stored()).links).toEqual(
        ids.map((subjectId) => ({ subjectId, standardId: classId })),
      );
      expect(emit.mock.calls.map(([pattern]) => pattern)).toEqual([
        'SUBJECT.created',
        'SUBJECT.created',
      ]);
      emit.mockRestore();
    });

    it('links a subject the institute has, by name or code, without changing it', async () => {
      await affiliate('CBSE');
      const classId = await addClass(11);
      const byCode = await addSubject('Bhautiki', '042');
      const byName = await addSubject(' CHEMISTRY ', null);
      const inClass = await addSubject('Biology', null, classId);
      const emit = vi.spyOn(app.app.get(EventBusService), 'emit');

      const result = await imported(classId, [
        'CBSE:Physics',
        'CBSE:Chemistry',
        'CBSE:Biology',
        'CBSE:History',
      ]);

      expect(result.created.map((subject) => subject.name)).toEqual(['History']);
      expect(result.linked.map((subject) => subject.id).sort()).toEqual([byCode, byName].sort());
      expect(result.alreadyInClass).toBe(1);
      const now = await stored();
      expect(now.subjects).toHaveLength(4);
      expect(now.links.map((link) => link.subjectId).sort()).toEqual(
        [byCode, byName, inClass, result.created[0].id].sort(),
      );
      const [kept] = await asAdmin((tx) =>
        tx
          .select({ name: subjects.name, theoryMarks: subjects.theoryMarks })
          .from(subjects)
          .where(eq(subjects.id, byCode)),
      );
      expect(kept).toEqual({ name: 'Bhautiki', theoryMarks: 55 });
      expect(emit.mock.calls.map(([pattern]) => pattern).sort()).toEqual([
        'SUBJECT.assigned_to_standard',
        'SUBJECT.assigned_to_standard',
        'SUBJECT.created',
      ]);
      emit.mockRestore();
    });

    it('is audited on the class, with the subjects created and linked', async () => {
      await affiliate('CBSE');
      const classId = await addClass(11);
      const chemistry = await addSubject('Chemistry', '043');
      const emit = vi.spyOn(app.app.get(AuditEmitter), 'emit');

      const { created } = await imported(classId, ['CBSE:Physics', 'CBSE:Chemistry']);

      expect(emit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'importCatalogSubjects',
          entityType: 'Standard',
          entityId: classId,
          changes: {
            subjectsCreated: { old: null, new: [{ id: created[0].id, name: 'Physics' }] },
            subjectsLinked: { old: null, new: [{ id: chemistry, name: 'Chemistry' }] },
          },
        }),
      );
      emit.mockRestore();
    });

    it('changes nothing the second time', async () => {
      await affiliate('CBSE');
      const classId = await addClass(11);
      await imported(classId, ['CBSE:Physics']);
      const before = await stored();

      expect(await imported(classId, ['CBSE:Physics', 'CBSE:Physics'])).toEqual({
        created: [],
        linked: [],
        alreadyInClass: 1,
      });
      expect(await stored()).toEqual(before);
    });

    it('gives a removed subject back to the class, and does not bring a deleted one back', async () => {
      await affiliate('CBSE');
      const classId = await addClass(11);
      const first = await imported(classId, ['CBSE:Physics']);
      await asAdmin((tx) =>
        tx
          .update(standardSubjects)
          .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
          .where(eq(standardSubjects.subjectId, first.created[0].id)),
      );
      const again = await imported(classId, ['CBSE:Physics']);
      expect(again.linked).toEqual([{ id: first.created[0].id }]);

      await clear([a.tenantId]);
      await affiliate('CBSE');
      const fresh = await imported(classId, ['CBSE:Physics']);
      expect(fresh.created).toHaveLength(1);
      expect(fresh.created[0].id).not.toBe(first.created[0].id);
    });

    it.each([
      ['another class level', 'CBSE:Social Science'],
      ['another board', 'BSEH:Physics'],
      ['no catalog', 'CBSE:Alchemy'],
    ])('refuses a subject of %s and adds none of the others', async (_what, key) => {
      await affiliate('CBSE');
      await refused(await addClass(11), ['CBSE:Physics', key], ErrorCode.CATALOG_SUBJECT_NOT_FOUND);
    });

    it('refuses the catalog of a revoked affiliation', async () => {
      await affiliate('CBSE', a, AffiliationStatus.REVOKED);
      await refused(await addClass(11), ['CBSE:Physics'], ErrorCode.CATALOG_SUBJECT_NOT_FOUND);
    });

    it('refuses an empty choice and more than 100', async () => {
      await affiliate('CBSE');
      const classId = await addClass(11);
      await refused(classId, [], ErrorCode.VALIDATION_FAILED);
      await refused(
        classId,
        Array.from({ length: 101 }, () => 'CBSE:Physics'),
        ErrorCode.VALIDATION_FAILED,
      );
    });

    it('two imports at once, into two classes, make one subject', async () => {
      await affiliate('CBSE');
      const classes = [await addClass(11), await addClass(12)];
      const before = await stored();
      expect(before.subjects).toEqual([]);

      const results = await Promise.all(
        classes.map((classId) => imported(classId, ['CBSE:Physics', 'CBSE:Chemistry'])),
      );

      const now = await stored();
      expect(now.subjects.map((subject) => subject.name).sort()).toEqual(['Chemistry', 'Physics']);
      expect(now.links).toHaveLength(4);
      expect(results.flatMap((result) => result.created)).toHaveLength(2);
      expect(results.flatMap((result) => result.linked)).toHaveLength(2);
    });

    it('gives Class 11 its own Mathematics after Class 10, though both have code 041', async () => {
      await affiliate('CBSE');
      await imported(await addClass(10), ['CBSE:Mathematics Standard']);

      const result = await imported(await addClass(11), ['CBSE:Mathematics']);

      expect(result.created).toEqual([
        expect.objectContaining({ name: 'Mathematics', boardCode: '041' }),
      ]);
      expect((await stored()).subjects.map((subject) => subject.name).sort()).toEqual([
        'Mathematics',
        'Mathematics Standard',
      ]);
    });

    it('never links a subject that is being deleted', async () => {
      await affiliate('CBSE');
      const classId = await addClass(11);
      const doomed = await addSubject('Physics', '042');
      let settled = false;
      let pending: ReturnType<typeof importInto> | undefined;
      await asAdmin(async (tx) => {
        await tx
          .update(subjects)
          .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
          .where(eq(subjects.id, doomed));
        pending = importInto(classId, ['CBSE:Physics']);
        void pending.finally(() => {
          settled = true;
        });
        await setTimeout(800);
        expect(settled).toBe(false);
      });

      const result = (await pending)?.data?.importCatalogSubjects;
      expect(result).toMatchObject({ linked: [], alreadyInClass: 0 });
      expect((await stored()).links).toEqual([
        { subjectId: result?.created[0].id, standardId: classId },
      ]);
    });

    it('waits for the import of the same institute that is running', async () => {
      await affiliate('CBSE');
      const classId = await addClass(11);
      let settled = false;
      let pending: ReturnType<typeof importInto> | undefined;
      await asAdmin(async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`subject-import:${a.tenantId}`}, 0))`,
        );
        pending = importInto(classId, ['CBSE:Physics']);
        void pending.finally(() => {
          settled = true;
        });
        await setTimeout(800);
        expect(settled).toBe(false);
        await tx.insert(subjects).values({ tenantId: a.tenantId, name: 'Physics', ...BY });
      });

      const res = await pending;
      expect(res?.data?.importCatalogSubjects).toMatchObject({ created: [], alreadyInClass: 0 });
      expect(res?.data?.importCatalogSubjects.linked).toHaveLength(1);
    });
  });

  describe('who may', () => {
    it('a class of another institute answers like an unknown one, and nothing is written', async () => {
      await affiliate('CBSE');
      await affiliate('CBSE', b);
      const read = await catalogOf(standardOfB);
      expect(read.errors?.[0]?.extensions?.code).toBe(ErrorCode.STANDARD_NOT_FOUND);
      await refused(standardOfB, ['CBSE:Physics'], ErrorCode.STANDARD_NOT_FOUND);

      const own = await catalogOf(standardOfB, tokenB);
      expect(own.data?.subjectCatalog.boards).toEqual(['CBSE']);
    });

    it('a deleted class is not found', async () => {
      await affiliate('CBSE');
      const classId = await addClass(11);
      await asAdmin((tx) =>
        tx
          .update(standards)
          .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
          .where(eq(standards.id, classId)),
      );
      await refused(classId, ['CBSE:Physics'], ErrorCode.STANDARD_NOT_FOUND);
    });

    it('a teacher reads neither the catalog nor imports from it', async () => {
      await affiliate('CBSE');
      const classId = await addClass(11);
      const teacher = await createTestTeacher(app.db, a.tenantId);
      const token = tokenOf(teacher);

      const read = await catalogOf(classId, token);
      expect(read.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
      await refused(classId, ['CBSE:Physics'], ErrorCode.FORBIDDEN, token);
      await cleanupTestTeacher(app.db, teacher);
    });
  });
});
