/**
 * Subject ↔ standard / section links: removing a link must take effect.
 * A hard DELETE as `roviq_app` is blocked by RLS and removes nothing, so the
 * repository soft-deletes instead.
 */
import { ErrorCode } from '@roviq/common-types';
import {
  academicYears,
  memberships,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  sectionSubjects,
  sectionSubjectsLive,
  sections,
  standardSubjects,
  standardSubjectsLive,
  standards,
  subjects,
  withAdmin,
} from '@roviq/database';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  createTestTeacher,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../../app/app.module.ts';

describe('Subject links (integration)', () => {
  let result: IntegrationAppResult;
  let institute: TestInstitute;
  let token: string;
  let subjectId: string;
  let standardId: string;
  let sectionId: string;
  /** A section of another class, which does not teach the subject. */
  let otherClassSectionId: string;
  let otherStandardId: string;

  const admin = <T>(fn: Parameters<typeof withAdmin<T>>[2]) =>
    withAdmin(result.db, mkAdminCtx('test:subject-links'), fn);

  const tokenOf = (member: { userId: string; membershipId: string; roleId: string }) =>
    createInstituteToken({
      sub: member.userId,
      tenantId: institute.tenantId,
      membershipId: member.membershipId,
      roleId: member.roleId,
    });

  async function run(mutation: string, target: 'standardId' | 'sectionId', id: string) {
    const response = await gqlRequest<Record<string, { id: string }>>(result.httpServer, {
      query: `mutation($subjectId: ID!, $target: ID!) { ${mutation}(subjectId: $subjectId, ${target}: $target) { id } }`,
      token,
      variables: { subjectId, target: id },
    });
    expect(response.errors).toBeUndefined();
  }

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    institute = await createTestInstitute(result.db);
    token = createInstituteToken({
      sub: institute.userId,
      tenantId: institute.tenantId,
      membershipId: institute.membershipId,
      roleId: institute.roleId,
    });
    const audit = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
    const tenantId = institute.tenantId;
    await admin(async (tx) => {
      const [year] = await tx
        .insert(academicYears)
        .values({
          tenantId,
          label: '2025-26',
          startDate: '2025-04-01',
          endDate: '2026-03-31',
          isActive: false,
          ...audit,
        })
        .returning({ id: academicYears.id });
      const [standard] = await tx
        .insert(standards)
        .values({
          tenantId,
          academicYearId: year.id,
          name: { en: 'Class 5' },
          numericOrder: 5,
          level: 'PRIMARY',
          ...audit,
        })
        .returning({ id: standards.id });
      const [section] = await tx
        .insert(sections)
        .values({
          tenantId,
          standardId: standard.id,
          academicYearId: year.id,
          name: { en: 'A' },
          displayLabel: 'Class 5-A',
          capacity: 40,
          ...audit,
        })
        .returning({ id: sections.id });
      const [subject] = await tx
        .insert(subjects)
        .values({ tenantId, name: 'Mathematics', ...audit })
        .returning({ id: subjects.id });
      const [otherStandard] = await tx
        .insert(standards)
        .values({
          tenantId,
          academicYearId: year.id,
          name: { en: 'Class 6' },
          numericOrder: 6,
          level: 'UPPER_PRIMARY',
          ...audit,
        })
        .returning({ id: standards.id });
      const [otherSection] = await tx
        .insert(sections)
        .values({
          tenantId,
          standardId: otherStandard.id,
          academicYearId: year.id,
          name: { en: 'A' },
          displayLabel: 'Class 6-A',
          capacity: 40,
          ...audit,
        })
        .returning({ id: sections.id });
      otherClassSectionId = otherSection.id;
      otherStandardId = otherStandard.id;
      standardId = standard.id;
      sectionId = section.id;
      subjectId = subject.id;
    });
  });

  afterAll(async () => {
    await result?.close();
  });

  it('removeSubjectFromStandard soft-deletes the link and allows re-assigning', async () => {
    await run('assignSubjectToStandard', 'standardId', standardId);
    await run('removeSubjectFromStandard', 'standardId', standardId);

    const pair = and(
      eq(standardSubjects.subjectId, subjectId),
      eq(standardSubjects.standardId, standardId),
    );
    const base = await admin((tx) =>
      tx
        .select({ deletedAt: standardSubjects.deletedAt, deletedBy: standardSubjects.deletedBy })
        .from(standardSubjects)
        .where(pair),
    );
    expect(base).toHaveLength(1);
    expect(base[0].deletedAt).toBeInstanceOf(Date);
    expect(base[0].deletedBy).toBe(institute.userId);

    const liveCount = () =>
      admin((tx) =>
        tx
          .select({ id: standardSubjectsLive.id })
          .from(standardSubjectsLive)
          .where(
            and(
              eq(standardSubjectsLive.subjectId, subjectId),
              eq(standardSubjectsLive.standardId, standardId),
            ),
          ),
      );
    expect(await liveCount()).toEqual([]);

    await run('assignSubjectToStandard', 'standardId', standardId);
    expect(await liveCount()).toHaveLength(1);
  });

  it('removeSubjectFromSection soft-deletes the link and allows re-assigning', async () => {
    await run('assignSubjectToSection', 'sectionId', sectionId);
    await run('removeSubjectFromSection', 'sectionId', sectionId);

    const base = await admin((tx) =>
      tx
        .select({ deletedAt: sectionSubjects.deletedAt, deletedBy: sectionSubjects.deletedBy })
        .from(sectionSubjects)
        .where(
          and(eq(sectionSubjects.subjectId, subjectId), eq(sectionSubjects.sectionId, sectionId)),
        ),
    );
    expect(base).toHaveLength(1);
    expect(base[0].deletedAt).toBeInstanceOf(Date);
    expect(base[0].deletedBy).toBe(institute.userId);

    const liveCount = () =>
      admin((tx) =>
        tx
          .select({ id: sectionSubjectsLive.id })
          .from(sectionSubjectsLive)
          .where(
            and(
              eq(sectionSubjectsLive.subjectId, subjectId),
              eq(sectionSubjectsLive.sectionId, sectionId),
            ),
          ),
      );
    expect(await liveCount()).toEqual([]);

    await run('assignSubjectToSection', 'sectionId', sectionId);
    expect(await liveCount()).toHaveLength(1);
  });

  describe('a section of a class that does not teach the subject', () => {
    const storedLinks = () =>
      admin((tx) =>
        tx
          .select({ subjectId: sectionSubjects.subjectId, sectionId: sectionSubjects.sectionId })
          .from(sectionSubjects)
          .where(eq(sectionSubjects.tenantId, institute.tenantId)),
      );
    const storedSubjects = () =>
      admin((tx) =>
        tx
          .select({ id: subjects.id })
          .from(subjects)
          .where(eq(subjects.tenantId, institute.tenantId)),
      );

    it('is refused by assignSubjectToSection, and nothing is stored', async () => {
      const before = await storedLinks();
      const response = await gqlRequest(result.httpServer, {
        query: `mutation($subjectId: ID!, $sectionId: ID!) {
          assignSubjectToSection(subjectId: $subjectId, sectionId: $sectionId) { id }
        }`,
        token,
        variables: { subjectId, sectionId: otherClassSectionId },
      });

      expect(response.errors?.[0]?.extensions?.code).toBe(ErrorCode.SECTION_NOT_FOUND);
      expect(response.data).toBeNull();
      expect(await storedLinks()).toEqual(before);
    });

    it.each([
      ['of another class', () => [standardId]],
      ['when no class is named', () => []],
    ])('is refused by createSubject %s, and nothing is stored', async (_case, standardIds) => {
      const before = { links: await storedLinks(), subjects: await storedSubjects() };
      const response = await gqlRequest(result.httpServer, {
        query: `mutation($standardIds: [ID!], $sectionIds: [ID!]) {
          createSubject(input: { name: "Physics", standardIds: $standardIds, sectionIds: $sectionIds }) { id }
        }`,
        token,
        variables: { standardIds: standardIds(), sectionIds: [otherClassSectionId] },
      });

      expect(response.errors?.[0]?.extensions?.code).toBe(ErrorCode.SECTION_NOT_FOUND);
      expect(response.data).toBeNull();
      expect({ links: await storedLinks(), subjects: await storedSubjects() }).toEqual(before);
    });

    it('loses a link it already has', async () => {
      await admin((tx) =>
        tx.insert(sectionSubjects).values({
          tenantId: institute.tenantId,
          subjectId,
          sectionId: otherClassSectionId,
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
        }),
      );
      await run('removeSubjectFromSection', 'sectionId', otherClassSectionId);

      const live = await admin((tx) =>
        tx
          .select({ id: sectionSubjectsLive.id })
          .from(sectionSubjectsLive)
          .where(eq(sectionSubjectsLive.sectionId, otherClassSectionId)),
      );
      expect(live).toEqual([]);
    });
  });

  it('removeSubjectFromStandard also removes the subject from that class, and only there', async () => {
    const liveSections = () =>
      admin((tx) =>
        tx
          .select({ sectionId: sectionSubjectsLive.sectionId })
          .from(sectionSubjectsLive)
          .where(eq(sectionSubjectsLive.subjectId, subjectId)),
      );
    await run('assignSubjectToStandard', 'standardId', standardId);
    await run('assignSubjectToSection', 'sectionId', sectionId);
    await run('assignSubjectToStandard', 'standardId', otherStandardId);
    await run('assignSubjectToSection', 'sectionId', otherClassSectionId);

    await run('removeSubjectFromStandard', 'standardId', standardId);
    expect(await liveSections()).toEqual([{ sectionId: otherClassSectionId }]);

    await run('removeSubjectFromStandard', 'standardId', otherStandardId);
    expect(await liveSections()).toEqual([]);
    await run('assignSubjectToStandard', 'standardId', standardId);
  });

  describe('sectionSubjectLinks', () => {
    const list = (asToken: string) =>
      gqlRequest<{ sectionSubjectLinks: unknown[] }>(result.httpServer, {
        query: `query($standardId: ID!) {
          sectionSubjectLinks(standardId: $standardId) { subjectId sectionId }
        }`,
        token: asToken,
        variables: { standardId },
      });

    it('lists the live links of the class', async () => {
      await run('assignSubjectToSection', 'sectionId', sectionId);
      const linked = await list(token);
      expect(linked.errors).toBeUndefined();
      expect(linked.data?.sectionSubjectLinks).toEqual([{ subjectId, sectionId }]);

      await run('removeSubjectFromSection', 'sectionId', sectionId);
      expect((await list(token)).data?.sectionSubjectLinks).toEqual([]);
    });

    it('leaves out a link of a subject the class does not teach', async () => {
      await admin(async (tx) => {
        const [untaught] = await tx
          .insert(subjects)
          .values({
            tenantId: institute.tenantId,
            name: 'Chemistry',
            createdBy: SYSTEM_USER_ID,
            updatedBy: SYSTEM_USER_ID,
          })
          .returning({ id: subjects.id });
        await tx.insert(sectionSubjects).values({
          tenantId: institute.tenantId,
          subjectId: untaught.id,
          sectionId,
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
        });
      });
      const listed = await list(token);
      expect(listed.errors).toBeUndefined();
      expect(listed.data?.sectionSubjectLinks).toEqual([]);
    });

    it('is open to a role that only reads subjects, which may not change a link', async () => {
      const teacher = await createTestTeacher(result.db, institute.tenantId);
      const teacherToken = tokenOf(teacher);

      expect((await list(teacherToken)).errors).toBeUndefined();
      for (const operation of ['assignSubjectToSection', 'removeSubjectFromSection']) {
        const response = await gqlRequest(result.httpServer, {
          query: `mutation($subjectId: ID!, $sectionId: ID!) {
            ${operation}(subjectId: $subjectId, sectionId: $sectionId) { id }
          }`,
          token: teacherToken,
          variables: { subjectId, sectionId },
        });
        expect(response.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
        expect(response.data).toBeNull();
      }
    });

    it('is refused to a role that does not read subjects', async () => {
      const member = await createTestTeacher(result.db, institute.tenantId);
      await admin(async (tx) => {
        await tx.update(roles).set({ abilities: [] }).where(eq(roles.id, member.roleId));
        await tx
          .update(memberships)
          .set({ abilities: [] })
          .where(eq(memberships.id, member.membershipId));
      });

      const response = await list(tokenOf(member));
      expect(response.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
      expect(response.data).toBeNull();
    });
  });
});
