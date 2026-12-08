/**
 * ROV-273: an institute publishes versioned privacy notices, and every consent record names the
 * notice the guardian was shown.
 */
import { randomUUID } from 'node:crypto';
import {
  AcademicStatus,
  AdmissionType,
  DEFAULT_ROLE_ABILITIES,
  ErrorCode,
  SocialCategory,
} from '@roviq/common-types';
import {
  consentRecords,
  type DrizzleDB,
  guardianProfiles,
  memberships,
  mkAdminCtx,
  privacyNotices,
  roles,
  SYSTEM_USER_ID,
  studentGuardianLinks,
  studentProfiles,
  users,
  withAdmin,
} from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import {
  createInstituteToken,
  createIntegrationApp,
  createPlatformToken,
  createTestInstitute,
  createTestTeacher,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../../app/app.module.ts';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const PURPOSE = 'PHOTO_VIDEO_MARKETING';
const EN = `English notice. ${'What we collect and why. '.repeat(10)}`.trim();
const HI = `हिंदी नोटिस। ${'हम क्या जानकारी लेते हैं और क्यों। '.repeat(10)}`.trim();

const PUBLISH = /* GraphQL */ `
  mutation Publish($input: PublishPrivacyNoticeInput!) {
    publishPrivacyNotice(input: $input) {
      version
      publishedAt
      texts { id language content }
    }
  }
`;
const ACTIVE = /* GraphQL */ `
  { activePrivacyNotice { version publishedAt texts { id language content } } }
`;
const VERSIONS = /* GraphQL */ `
  { privacyNotices { version isActive publishedAt languages consentCount guardianCount } }
`;
const GRANT = /* GraphQL */ `
  mutation Grant($student: ID!, $notice: ID!) {
    grantConsent(
      input: { studentProfileId: $student, purpose: ${PURPOSE}, privacyNoticeId: $notice }
    ) { id privacyNoticeId isGranted grantedAt withdrawnAt }
  }
`;
const WITHDRAW = /* GraphQL */ `
  mutation Withdraw($student: ID!) {
    withdrawConsent(input: { studentProfileId: $student, purpose: ${PURPOSE} }) {
      id privacyNoticeId isGranted grantedAt withdrawnAt
    }
  }
`;

interface Active {
  version: number;
  publishedAt: string;
  texts: { id: string; language: string; content: string }[];
}
interface Version {
  version: number;
  isActive: boolean;
  publishedAt: string | null;
  languages: string[];
  consentCount: number;
  guardianCount: number;
}
interface ConsentRow {
  id: string;
  privacyNoticeId: string;
  isGranted: boolean;
  grantedAt: string | null;
  withdrawnAt: string | null;
}

describe('privacy notices (ROV-273)', () => {
  let result: IntegrationAppResult;

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
  });
  afterAll(async () => {
    await result?.close();
  });

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx('test:privacy-notice'), fn);

  const send = <T>(token: string, query: string, variables?: Record<string, unknown>) =>
    gqlRequest<T>(result.httpServer, { query, variables, token });

  const tokenOf = (inst: TestInstitute) =>
    createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });

  const publish = async (token: string, texts: { language: string; content: string }[]) => {
    const res = await send<{ publishPrivacyNotice: Active }>(token, PUBLISH, { input: { texts } });
    expect(res.errors).toBeUndefined();
    if (!res.data) throw new Error('publishPrivacyNotice returned no data');
    return res.data.publishPrivacyNotice;
  };
  const english = (content = EN) => [{ language: 'en', content }];
  const idOf = (notice: Active, language = 'en') =>
    notice.texts.find((text) => text.language === language)?.id ?? '';

  const noticesOf = (tenantId: string) =>
    asAdmin((tx) =>
      tx
        .select({
          id: privacyNotices.id,
          version: privacyNotices.noticeVersion,
          language: privacyNotices.language,
          content: privacyNotices.content,
          isActive: privacyNotices.isActive,
          updatedBy: privacyNotices.updatedBy,
          rowVersion: privacyNotices.version,
        })
        .from(privacyNotices)
        .where(eq(privacyNotices.tenantId, tenantId))
        .orderBy(asc(privacyNotices.noticeVersion), asc(privacyNotices.language)),
    );

  const consentsOf = (tenantId: string) =>
    asAdmin((tx) =>
      tx
        .select({
          id: consentRecords.id,
          isGranted: consentRecords.isGranted,
          noticeId: consentRecords.privacyNoticeId,
        })
        .from(consentRecords)
        .where(eq(consentRecords.tenantId, tenantId))
        .orderBy(asc(consentRecords.id)),
    );

  async function insertMember(tx: DrizzleDB, inst: TestInstitute, roleId: string) {
    const name = `notice_${randomUUID().slice(0, 12)}`;
    const [user] = await tx
      .insert(users)
      .values({ email: `${name}@test.local`, username: name, passwordHash: 'not-a-hash', ...BY })
      .returning({ id: users.id });
    const [membership] = await tx
      .insert(memberships)
      .values({ userId: user.id, roleId, tenantId: inst.tenantId, abilities: [], ...BY })
      .returning({ id: memberships.id });
    return { userId: user.id, membershipId: membership.id };
  }

  /** A guardian with the parent role and one linked child. */
  async function family(inst: TestInstitute) {
    return asAdmin(async (tx) => {
      const [role] = await tx
        .insert(roles)
        .values({
          tenantId: inst.tenantId,
          name: { en: `parent ${randomUUID().slice(0, 8)}` },
          abilities: DEFAULT_ROLE_ABILITIES.parent,
          ...BY,
        })
        .returning({ id: roles.id });
      const guardian = await insertMember(tx, inst, role.id);
      const child = await insertMember(tx, inst, role.id);
      const [student] = await tx
        .insert(studentProfiles)
        .values({
          tenantId: inst.tenantId,
          ...child,
          admissionNumber: `ADM-${randomUUID().slice(0, 8)}`,
          admissionDate: '2026-04-01',
          admissionType: AdmissionType.NEW,
          academicStatus: AcademicStatus.ENROLLED,
          socialCategory: SocialCategory.GENERAL,
          ...BY,
        })
        .returning({ id: studentProfiles.id });
      const [profile] = await tx
        .insert(guardianProfiles)
        .values({ tenantId: inst.tenantId, ...guardian, ...BY })
        .returning({ id: guardianProfiles.id });
      await tx.insert(studentGuardianLinks).values({
        tenantId: inst.tenantId,
        studentProfileId: student.id,
        guardianProfileId: profile.id,
        relationship: 'MOTHER',
        isPrimaryContact: true,
        ...BY,
      });
      return {
        student: student.id,
        token: createInstituteToken({
          sub: guardian.userId,
          tenantId: inst.tenantId,
          membershipId: guardian.membershipId,
          roleId: role.id,
        }),
      };
    });
  }

  describe('publishing', () => {
    let inst: TestInstitute;
    let other: TestInstitute;
    let token: string;

    beforeEach(async () => {
      inst = await createTestInstitute(result.db);
      other = await createTestInstitute(result.db);
      token = tokenOf(inst);
    });

    it('should publish version 1 to every member, in that institute only', async () => {
      const before = await send<{ activePrivacyNotice: Active | null }>(token, ACTIVE);
      expect(before.errors).toBeUndefined();
      expect(before.data?.activePrivacyNotice).toBeNull();

      const notice = await publish(token, [
        { language: 'hi', content: HI },
        { language: 'en', content: `  ${EN}\r\nSecond line  ` },
      ]);
      expect(notice.version).toBe(1);
      expect(notice.texts.map(({ language, content }) => ({ language, content }))).toEqual([
        { language: 'en', content: `${EN}\nSecond line` },
        { language: 'hi', content: HI },
      ]);

      const { token: parent } = await family(inst);
      const seen = await send<{ activePrivacyNotice: Active | null }>(parent, ACTIVE);
      expect(seen.data?.activePrivacyNotice).toEqual(notice);
      const elsewhere = await send<{ activePrivacyNotice: Active | null }>(tokenOf(other), ACTIVE);
      expect(elsewhere.data?.activePrivacyNotice).toBeNull();
      const history = await send<{ privacyNotices: Version[] }>(tokenOf(other), VERSIONS);
      expect(history.data?.privacyNotices).toEqual([]);
    });

    it('should retire version 1 and keep its text when version 2 is published', async () => {
      const v1 = await publish(token, [...english(), { language: 'hi', content: HI }]);
      const v2 = await publish(token, english(`${EN} changed`));
      expect(v2.version).toBe(2);

      const active = await send<{ activePrivacyNotice: Active | null }>(token, ACTIVE);
      expect(active.data?.activePrivacyNotice).toEqual(v2);
      expect(await noticesOf(inst.tenantId)).toEqual([
        {
          id: idOf(v1),
          version: 1,
          language: 'en',
          content: EN,
          isActive: false,
          updatedBy: inst.userId,
          rowVersion: 2,
        },
        {
          id: idOf(v1, 'hi'),
          version: 1,
          language: 'hi',
          content: HI,
          isActive: false,
          updatedBy: inst.userId,
          rowVersion: 2,
        },
        {
          id: idOf(v2),
          version: 2,
          language: 'en',
          content: `${EN} changed`,
          isActive: true,
          updatedBy: inst.userId,
          rowVersion: 1,
        },
      ]);
    });

    it('should leave the notice of another institute as it is', async () => {
      await publish(tokenOf(other), english());
      const before = await noticesOf(other.tenantId);
      await publish(token, english());
      await publish(token, english());
      expect(await noticesOf(other.tenantId)).toEqual(before);
    });

    it('should give two publishes at once two versions and one active text per language', async () => {
      const published = await Promise.all([
        publish(token, english(`${EN} first`)),
        publish(token, english(`${EN} second`)),
        publish(token, english(`${EN} third`)),
      ]);
      expect(published.map((notice) => notice.version).sort()).toEqual([1, 2, 3]);
      const active = (await noticesOf(inst.tenantId)).filter((row) => row.isActive);
      expect(active.map((row) => row.version)).toEqual([3]);
    });

    it('should count from 1 beside the placeholder and show it without a publish time', async () => {
      await asAdmin((tx) =>
        tx.insert(privacyNotices).values({
          tenantId: inst.tenantId,
          noticeVersion: 0,
          language: 'en',
          content: 'Recorded before privacy notices were introduced.',
          isActive: false,
          ...BY,
        }),
      );
      expect(
        (await send<{ activePrivacyNotice: Active | null }>(token, ACTIVE)).data
          ?.activePrivacyNotice,
      ).toBeNull();
      expect((await publish(token, english())).version).toBe(1);
      const history = await send<{ privacyNotices: Version[] }>(token, VERSIONS);
      expect(history.errors).toBeUndefined();
      expect(
        history.data?.privacyNotices.map(({ version, isActive, publishedAt }) => ({
          version,
          isActive,
          published: publishedAt !== null,
        })),
      ).toEqual([
        { version: 1, isActive: true, published: true },
        { version: 0, isActive: false, published: false },
      ]);
    });

    it.each([
      ['no text at all', []],
      ['no English text', [{ language: 'hi', content: HI }]],
      ['an unknown language', [...english(), { language: 'fr', content: EN }]],
      ['a language given twice', [...english(), ...english()]],
      ['a text that is too short', english('Too short')],
      ['white space instead of text', english(' '.repeat(300))],
      ['a text that is too long', english('x'.repeat(15_001))],
      ['a control character', english(`${EN}\u0007`)],
    ])('should refuse %s and store nothing', async (_case, texts) => {
      const res = await send(token, PUBLISH, { input: { texts } });
      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.PRIVACY_NOTICE_INVALID);
      expect(await noticesOf(inst.tenantId)).toEqual([]);
    });

    it('should accept the longest text in both languages', async () => {
      const longest = 'क'.repeat(15_000);
      const notice = await publish(token, [
        { language: 'en', content: 'x'.repeat(15_000) },
        { language: 'hi', content: longest },
      ]);
      expect(notice.texts.map((text) => text.content.length)).toEqual([15_000, 15_000]);
    });

    it('should let a teacher read the notice, and refuse publishing and the history', async () => {
      const notice = await publish(token, english());
      const teacher = await createTestTeacher(result.db, inst.tenantId);
      const teacherToken = createInstituteToken({
        sub: teacher.userId,
        tenantId: inst.tenantId,
        membershipId: teacher.membershipId,
        roleId: teacher.roleId,
      });
      const before = await noticesOf(inst.tenantId);
      const read = await send<{ activePrivacyNotice: Active | null }>(teacherToken, ACTIVE);
      expect(read.data?.activePrivacyNotice).toEqual(notice);
      const refused = [
        await send(teacherToken, PUBLISH, { input: { texts: english() } }),
        await send(teacherToken, VERSIONS),
      ];
      for (const res of refused) {
        expect(res.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
      }
      expect(await noticesOf(inst.tenantId)).toEqual(before);
    });

    it('should refuse a platform token on every operation', async () => {
      const platform = createPlatformToken({
        sub: inst.userId,
        membershipId: inst.membershipId,
        roleId: inst.roleId,
      });
      for (const [query, variables] of [
        [ACTIVE, undefined],
        [VERSIONS, undefined],
        [PUBLISH, { input: { texts: english() } }],
      ] as const) {
        const res = await send(platform, query, variables);
        expect(res.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
      }
    });
  });

  describe('consent under a notice (ROV-173 compliance #5)', () => {
    let inst: TestInstitute;
    let other: TestInstitute;
    let admin: string;
    let guardian: { student: string; token: string };

    beforeEach(async () => {
      inst = await createTestInstitute(result.db);
      other = await createTestInstitute(result.db);
      admin = tokenOf(inst);
      guardian = await family(inst);
    });

    const grant = (notice: string) =>
      send<{ grantConsent: ConsentRow }>(guardian.token, GRANT, {
        student: guardian.student,
        notice,
      });
    const withdraw = () =>
      send<{ withdrawConsent: ConsentRow }>(guardian.token, WITHDRAW, {
        student: guardian.student,
      });

    it('should store the notice shown, in either language, with the grant', async () => {
      const notice = await publish(admin, [...english(), { language: 'hi', content: HI }]);
      const inEnglish = await grant(idOf(notice));
      expect(inEnglish.errors).toBeUndefined();
      expect(inEnglish.data?.grantConsent).toMatchObject({
        privacyNoticeId: idOf(notice),
        isGranted: true,
        withdrawnAt: null,
      });
      expect(
        Math.abs(Date.parse(inEnglish.data?.grantConsent.grantedAt ?? '') - Date.now()),
      ).toBeLessThan(60_000);
      const inHindi = await grant(idOf(notice, 'hi'));
      expect(inHindi.errors).toBeUndefined();
      expect((await consentsOf(inst.tenantId)).map((row) => row.noticeId)).toEqual([
        idOf(notice),
        idOf(notice, 'hi'),
      ]);
    });

    it('should refuse a grant while no notice is published', async () => {
      const emit = vi.spyOn(EventBusService.prototype, 'emit').mockClear();
      for (const notice of [randomUUID(), idOf(await publish(tokenOf(other), english()))]) {
        const res = await grant(notice);
        expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.PRIVACY_NOTICE_NOT_PUBLISHED);
        expect(res.data).toBeNull();
      }
      expect(await consentsOf(inst.tenantId)).toEqual([]);
      expect(emit.mock.calls.map(([pattern]) => pattern)).toEqual([]);
    });

    it('should refuse an old version, another institute and an unknown id alike', async () => {
      const old = await publish(admin, english());
      await publish(admin, english(`${EN} changed`));
      const foreign = await publish(tokenOf(other), english());
      const emit = vi.spyOn(EventBusService.prototype, 'emit').mockClear();

      const answers = [];
      for (const notice of [idOf(old), idOf(foreign), randomUUID()]) {
        const res = await grant(notice);
        expect(res.data).toBeNull();
        answers.push({
          code: res.errors?.[0]?.extensions?.code,
          message: res.errors?.[0]?.message,
        });
      }
      expect(answers[0]?.code).toBe(ErrorCode.PRIVACY_NOTICE_OUTDATED);
      expect(answers[1]).toEqual(answers[0]);
      expect(answers[2]).toEqual(answers[0]);
      expect(await consentsOf(inst.tenantId)).toEqual([]);
      expect(await consentsOf(other.tenantId)).toEqual([]);
      expect(emit.mock.calls.map(([pattern]) => pattern)).toEqual([]);
    });

    it('should keep version 1 on a consent given under it, and on its withdrawal', async () => {
      const v1 = await publish(admin, english());
      expect((await grant(idOf(v1))).errors).toBeUndefined();
      const v2 = await publish(admin, english(`${EN} changed`));

      const withdrawn = await withdraw();
      expect(withdrawn.errors).toBeUndefined();
      expect(withdrawn.data?.withdrawConsent).toMatchObject({
        privacyNoticeId: idOf(v1),
        isGranted: false,
        grantedAt: null,
      });
      expect((await grant(idOf(v2))).errors).toBeUndefined();
      expect((await withdraw()).data?.withdrawConsent.privacyNoticeId).toBe(idOf(v2));
      expect(await consentsOf(inst.tenantId)).toEqual([
        expect.objectContaining({ isGranted: true, noticeId: idOf(v1) }),
        expect.objectContaining({ isGranted: false, noticeId: idOf(v1) }),
        expect.objectContaining({ isGranted: true, noticeId: idOf(v2) }),
        expect.objectContaining({ isGranted: false, noticeId: idOf(v2) }),
      ]);

      const history = await send<{ privacyNotices: Version[] }>(admin, VERSIONS);
      expect(
        history.data?.privacyNotices.map(({ version, languages, consentCount, guardianCount }) => ({
          version,
          languages,
          consentCount,
          guardianCount,
        })),
      ).toEqual([
        { version: 2, languages: ['en'], consentCount: 2, guardianCount: 1 },
        { version: 1, languages: ['en'], consentCount: 2, guardianCount: 1 },
      ]);
    });

    it('should store the active English notice on a withdrawal that has no grant', async () => {
      const notice = await publish(admin, [...english(), { language: 'hi', content: HI }]);
      const res = await withdraw();
      expect(res.errors).toBeUndefined();
      expect(res.data?.withdrawConsent.privacyNoticeId).toBe(idOf(notice));
    });

    it("should not take another family's grant for the one being withdrawn", async () => {
      const v1 = await publish(admin, english());
      const neighbour = await family(inst);
      const theirs = await send<{ grantConsent: ConsentRow }>(neighbour.token, GRANT, {
        student: neighbour.student,
        notice: idOf(v1),
      });
      expect(theirs.errors).toBeUndefined();
      const v2 = await publish(admin, english(`${EN} changed`));
      expect((await withdraw()).data?.withdrawConsent.privacyNoticeId).toBe(idOf(v2));
    });

    it('should refuse a withdrawal only where no notice was ever published', async () => {
      const emit = vi.spyOn(EventBusService.prototype, 'emit').mockClear();
      const res = await withdraw();
      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.PRIVACY_NOTICE_NOT_PUBLISHED);
      expect(await consentsOf(inst.tenantId)).toEqual([]);
      expect(emit.mock.calls.map(([pattern]) => pattern)).toEqual([]);
    });

    it('should withdraw when the notice of the grant was deleted, naming the next one', async () => {
      const softDelete = (id: string) =>
        asAdmin((tx) =>
          tx
            .update(privacyNotices)
            .set({ isActive: false, deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
            .where(eq(privacyNotices.id, id)),
        );
      const v1 = await publish(admin, english());
      expect((await grant(idOf(v1))).errors).toBeUndefined();
      const v2 = await publish(admin, english(`${EN} second`));
      expect((await grant(idOf(v2))).errors).toBeUndefined();
      const v3 = await publish(admin, english(`${EN} third`));
      const withdrawnUnder = async () => {
        const res = await withdraw();
        expect(res.errors).toBeUndefined();
        return res.data?.withdrawConsent.privacyNoticeId;
      };

      await softDelete(idOf(v2));
      expect(await withdrawnUnder()).toBe(idOf(v1));
      await softDelete(idOf(v1));
      expect(await withdrawnUnder()).toBe(idOf(v3));
      await asAdmin((tx) =>
        tx
          .update(privacyNotices)
          .set({ isActive: false })
          .where(eq(privacyNotices.id, idOf(v3))),
      );
      expect(await withdrawnUnder()).toBe(idOf(v3));
      await softDelete(idOf(v3));
      const refused = await withdraw();
      expect(refused.errors?.[0]?.extensions?.code).toBe(ErrorCode.PRIVACY_NOTICE_NOT_PUBLISHED);
    });

    it('should withdraw a consent recorded under the placeholder while no notice is active', async () => {
      const placeholder = await asAdmin(async (tx) => {
        const [notice] = await tx
          .insert(privacyNotices)
          .values({
            tenantId: inst.tenantId,
            noticeVersion: 0,
            language: 'en',
            content: 'Recorded before privacy notices were introduced.',
            isActive: false,
            ...BY,
          })
          .returning({ id: privacyNotices.id });
        const [profile] = await tx
          .select({ id: studentGuardianLinks.guardianProfileId })
          .from(studentGuardianLinks)
          .where(
            and(
              eq(studentGuardianLinks.tenantId, inst.tenantId),
              eq(studentGuardianLinks.studentProfileId, guardian.student),
            ),
          );
        await tx.insert(consentRecords).values({
          tenantId: inst.tenantId,
          guardianProfileId: profile.id,
          studentProfileId: guardian.student,
          purpose: PURPOSE,
          isGranted: true,
          grantedAt: new Date(),
          privacyNoticeId: notice.id,
        });
        return notice.id;
      });
      const res = await withdraw();
      expect(res.errors).toBeUndefined();
      expect(res.data?.withdrawConsent.privacyNoticeId).toBe(placeholder);
    });
  });
});
