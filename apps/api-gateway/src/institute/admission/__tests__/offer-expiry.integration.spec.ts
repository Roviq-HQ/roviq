/**
 * ROV-270: an admission offer carries a deadline; nobody can accept it afterwards, and the expiry
 * job moves it to EXPIRED in its own institute only. The job's cases are ROV-173 compliance #16.
 */
import assert from 'node:assert';
import {
  AdmissionApplicationStatus,
  ErrorCode,
  MAX_OFFER_VALIDITY_DAYS,
} from '@roviq/common-types';
import {
  academicYears,
  admissionApplications,
  mkAdminCtx,
  SYSTEM_USER_ID,
  standards,
  withAdmin,
} from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import {
  cleanupTestTeacher,
  createInstituteToken,
  createIntegrationApp,
  createPlatformToken,
  createTestInstitute,
  createTestTeacher,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';
import { AppModule } from '../../../app/app.module.ts';
import { endOfInstituteDay, getInstituteToday } from '../../../common/timezone/index.ts';
import { OwnInstituteRepository } from '../../management/repositories/own-institute.repository.ts';
import { OfferExpiryRepository } from '../offer-expiry.repository.ts';
import { OfferExpiry } from '../offer-expiry.ts';
import { AdmissionRepository } from '../repositories/admission.repository.ts';

const ORIGIN = 'test:offer-expiry';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The test institutes keep the default timezone. */
const TZ = { timezone: 'Asia/Kolkata' };
const { OFFER_MADE, OFFER_ACCEPTED, EXPIRED, DOCUMENTS_VERIFIED, WITHDRAWN } =
  AdmissionApplicationStatus;

/** A date `days` after the institute's today. */
const day = (days: number) =>
  new Date(Date.parse(`${getInstituteToday(TZ)}T00:00:00Z`) + days * DAY)
    .toISOString()
    .slice(0, 10);
const past = () => new Date(Date.now() - HOUR);
const future = () => new Date(Date.now() + DAY);

const UPDATE = /* GraphQL */ `
  mutation UpdateApplication($id: ID!, $input: UpdateApplicationInput!) {
    updateApplication(id: $id, input: $input) {
      id
      status
      offeredAt
      offerExpiresAt
      offerAcceptBy
    }
  }
`;
const EXTEND = /* GraphQL */ `
  mutation ExtendApplicationOffer($id: ID!, $acceptBy: String!) {
    extendApplicationOffer(id: $id, acceptBy: $acceptBy) {
      id
      status
      offerExpiresAt
      offerAcceptBy
    }
  }
`;

const LIST = /* GraphQL */ `
  query ListApplications {
    listApplications(filter: { first: 50 }) {
      edges {
        node {
          id
          offerAcceptBy
        }
      }
    }
  }
`;

interface Side extends TestInstitute {
  yearId: string;
  standardId: string;
  token: string;
}

describe('admission offer deadlines (ROV-270)', () => {
  let result: IntegrationAppResult;
  let a: Side;
  let b: Side;
  let emit: MockInstance<EventBusService['emit']>;

  const setUp = async (): Promise<Side> => {
    const inst = await createTestInstitute(result.db);
    return withAdmin(result.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [year] = await tx
        .insert(academicYears)
        .values({
          tenantId: inst.tenantId,
          label: '2026-27',
          startDate: '2026-04-01',
          endDate: '2027-03-31',
          isActive: true,
          status: 'ACTIVE',
          ...BY,
        })
        .returning({ id: academicYears.id });
      const [standard] = await tx
        .insert(standards)
        .values({
          tenantId: inst.tenantId,
          academicYearId: year.id,
          name: { en: 'Class 1' },
          numericOrder: 1,
          level: 'PRIMARY',
          ...BY,
        })
        .returning({ id: standards.id });
      return {
        ...inst,
        yearId: year.id,
        standardId: standard.id,
        token: createInstituteToken({
          sub: inst.userId,
          tenantId: inst.tenantId,
          membershipId: inst.membershipId,
          roleId: inst.roleId,
        }),
      };
    });
  };

  const addApplication = async (
    side: Side,
    status: AdmissionApplicationStatus,
    offerExpiresAt: Date | null = null,
    deletedAt: Date | null = null,
  ) => {
    const [row] = await withAdmin(result.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .insert(admissionApplications)
        .values({
          tenantId: side.tenantId,
          academicYearId: side.yearId,
          standardId: side.standardId,
          formData: { studentName: 'Asha' },
          status,
          offerExpiresAt,
          deletedAt,
          ...BY,
        })
        .returning({ id: admissionApplications.id }),
    );
    return row.id;
  };

  const load = async (id: string) => {
    const [row] = await withAdmin(result.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .select({
          status: admissionApplications.status,
          offeredAt: admissionApplications.offeredAt,
          offerExpiresAt: admissionApplications.offerExpiresAt,
          offerAcceptedAt: admissionApplications.offerAcceptedAt,
          updatedBy: admissionApplications.updatedBy,
          updatedAt: admissionApplications.updatedAt,
          version: admissionApplications.version,
        })
        .from(admissionApplications)
        .where(eq(admissionApplications.id, id)),
    );
    assert(row);
    return row;
  };

  const update = (id: string, input: Record<string, unknown>, token = a.token) =>
    gqlRequest<{ updateApplication: { status: string; offerAcceptBy: string | null } }>(
      result.httpServer,
      { query: UPDATE, token, variables: { id, input } },
    );
  const extend = (id: string, acceptBy: string, token = a.token) =>
    gqlRequest<{ extendApplicationOffer: { status: string; offerAcceptBy: string } }>(
      result.httpServer,
      { query: EXTEND, token, variables: { id, acceptBy } },
    );
  const codeOf = (res: { errors?: ReadonlyArray<{ extensions?: { code?: unknown } }> }) =>
    res.errors?.[0]?.extensions?.code;

  /** The request answers `code`, the row stays as it was and no event leaves. */
  const refused = async (
    id: string,
    send: () => Promise<Parameters<typeof codeOf>[0]>,
    code: string,
  ) => {
    const before = await load(id);
    expect(codeOf(await send())).toBe(code);
    expect(await load(id)).toEqual(before);
    expect(emit).not.toHaveBeenCalled();
  };

  const repository = () => new OfferExpiryRepository(result.db);
  const logger = { log: vi.fn(), error: vi.fn() };
  const job = () => new OfferExpiry(repository(), result.app.get(EventBusService), logger);
  /** Status events of one institute; the job runs for every institute of the test database. */
  const eventsOf = (side: Side) =>
    emit.mock.calls.filter(
      ([, payload]) => (payload as { tenantId?: string }).tenantId === side.tenantId,
    );

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    a = await setUp();
    b = await setUp();
  });

  beforeEach(() => {
    emit = vi.spyOn(result.app.get(EventBusService), 'emit');
  });

  afterAll(async () => {
    await result?.close();
  });

  describe('the expiry job (ROV-173 compliance #16)', () => {
    it('should expire an overdue offer and emit one status event', async () => {
      const id = await addApplication(a, OFFER_MADE, past());
      const before = await load(id);

      await job().expireAll(new Date());

      const row = await load(id);
      expect(row.status).toBe(EXPIRED);
      expect(row.updatedBy).toBe(SYSTEM_USER_ID);
      expect(row.version).toBe(before.version + 1);
      expect(eventsOf(a)).toEqual([
        [
          EVENT_PATTERNS.APPLICATION.status_changed,
          { applicationId: id, oldStatus: OFFER_MADE, newStatus: EXPIRED, tenantId: a.tenantId },
        ],
      ]);
    });

    it('should leave every offer that is not open and overdue unchanged', async () => {
      const ids = [
        await addApplication(a, OFFER_MADE, future()),
        await addApplication(a, OFFER_MADE, null),
        await addApplication(a, OFFER_ACCEPTED, past()),
        await addApplication(a, WITHDRAWN, past()),
        await addApplication(a, OFFER_MADE, past(), new Date()),
      ];
      const before = await Promise.all(ids.map(load));

      await job().expireAll(new Date());

      expect(await Promise.all(ids.map(load))).toEqual(before);
      expect(eventsOf(a)).toEqual([]);
    });

    it('should change nothing the second time', async () => {
      const id = await addApplication(a, OFFER_MADE, past());
      await job().expireAll(new Date());
      const after = await load(id);
      emit.mockClear();

      await job().expireAll(new Date());

      expect(await load(id)).toEqual(after);
      expect(eventsOf(a)).toEqual([]);
    });

    it('should not touch another institute while expiring one', async () => {
      const own = await addApplication(a, OFFER_MADE, past());
      const other = await addApplication(b, OFFER_MADE, past());
      const tenants = await repository().tenantsWithOverdueOffers(new Date());
      expect(tenants).toContain(a.tenantId);
      expect(tenants).toContain(b.tenantId);

      expect(await repository().expireOverdue(a.tenantId, new Date())).toEqual([own]);

      expect((await load(other)).status).toBe(OFFER_MADE);
      await repository().expireOverdue(b.tenantId, new Date());
    });
  });

  describe('making an offer', () => {
    it('should store the end of the chosen day in the institute timezone', async () => {
      const id = await addApplication(a, DOCUMENTS_VERIFIED);
      const res = await update(id, { status: OFFER_MADE, offerAcceptBy: day(7) });
      expect(res.errors).toBeUndefined();

      expect(res.data?.updateApplication.offerAcceptBy).toBe(day(7));
      const row = await load(id);
      expect(row.status).toBe(OFFER_MADE);
      expect(row.offeredAt).not.toBeNull();
      expect(row.offerExpiresAt).toEqual(endOfInstituteDay(day(7), TZ));
    });

    it.each([0, MAX_OFFER_VALIDITY_DAYS])(
      'should accept a deadline %i days ahead',
      async (days) => {
        const id = await addApplication(a, DOCUMENTS_VERIFIED);
        const res = await update(id, { status: OFFER_MADE, offerAcceptBy: day(days) });
        expect(res.errors).toBeUndefined();
        expect((await load(id)).offerExpiresAt).toEqual(endOfInstituteDay(day(days), TZ));
      },
    );

    it.each([
      ['no date', () => undefined],
      ['an empty date', () => ''],
      ['yesterday', () => day(-1)],
      ['more than the limit', () => day(MAX_OFFER_VALIDITY_DAYS + 1)],
      ['a date with a time', () => `${day(3)}T10:00:00Z`],
      ['a day the calendar does not have', () => '2027-02-30'],
      ['a date written another way', () => '31/12/2026'],
    ])('should refuse an offer with %s', async (_label, acceptBy) => {
      const id = await addApplication(a, DOCUMENTS_VERIFIED);
      await refused(
        id,
        () => update(id, { status: OFFER_MADE, offerAcceptBy: acceptBy() }),
        ErrorCode.OFFER_DEADLINE_INVALID,
      );
    });

    it.each([
      ['a day', () => day(3)],
      ['an empty text', () => ''],
    ])(
      'should refuse %s as deadline of a status that is not an offer',
      async (_label, acceptBy) => {
        const id = await addApplication(a, OFFER_MADE, future());
        await refused(
          id,
          () => update(id, { status: OFFER_ACCEPTED, offerAcceptBy: acceptBy() }),
          ErrorCode.OFFER_DEADLINE_INVALID,
        );
      },
    );

    it('should take null as no deadline sent', async () => {
      const id = await addApplication(a, OFFER_MADE, future());
      const res = await update(id, { status: OFFER_ACCEPTED, offerAcceptBy: null });
      expect(res.errors).toBeUndefined();
      expect((await load(id)).status).toBe(OFFER_ACCEPTED);
    });

    it('should refuse EXPIRED as a direct status update', async () => {
      const id = await addApplication(a, OFFER_MADE, past());
      await refused(id, () => update(id, { status: EXPIRED }), ErrorCode.INVALID_STATE_TRANSITION);
    });
  });

  describe('offerAcceptBy', () => {
    it('should name the institute day at its boundary, and read the institute once', async () => {
      const lastMoment = endOfInstituteDay(day(4), TZ);
      const expected = new Map([
        [await addApplication(b, OFFER_MADE, lastMoment), day(4)],
        [await addApplication(b, OFFER_MADE, new Date(lastMoment.getTime() + 1)), day(5)],
        [await addApplication(b, OFFER_MADE, null), null],
        [await addApplication(b, DOCUMENTS_VERIFIED), null],
      ]);
      const find = vi.spyOn(result.app.get(OwnInstituteRepository), 'find');

      const res = await gqlRequest<{
        listApplications: { edges: { node: { id: string; offerAcceptBy: string | null } }[] };
      }>(result.httpServer, { query: LIST, token: b.token });

      expect(res.errors).toBeUndefined();
      const nodes = res.data?.listApplications.edges.map(({ node }) => node) ?? [];
      const answered = nodes.filter(({ id }) => expected.has(id));
      expect(new Map(answered.map((node) => [node.id, node.offerAcceptBy]))).toEqual(expected);
      expect(find).toHaveBeenCalledTimes(1);
    });
  });

  describe('accepting an offer', () => {
    it('should accept before the deadline, and without one', async () => {
      for (const deadline of [future(), null]) {
        const id = await addApplication(a, OFFER_MADE, deadline);
        const res = await update(id, { status: OFFER_ACCEPTED });
        expect(res.errors).toBeUndefined();
        expect((await load(id)).status).toBe(OFFER_ACCEPTED);
      }
    });

    it('should refuse after the deadline, before the job ran', async () => {
      const id = await addApplication(a, OFFER_MADE, past());
      await refused(id, () => update(id, { status: OFFER_ACCEPTED }), ErrorCode.OFFER_EXPIRED);
    });

    it('should not write an accept whose deadline passed between the check and the write', async () => {
      const id = await addApplication(a, OFFER_MADE, past());
      const before = await load(id);
      const written = await result.app
        .get(AdmissionRepository)
        .updateApplicationIfStatus(
          a.tenantId,
          id,
          OFFER_MADE,
          { status: OFFER_ACCEPTED, updatedBy: a.userId },
          new Date(),
        );
      expect(written).toBeNull();
      expect(await load(id)).toEqual(before);
    });

    it('should still withdraw an offer after its deadline', async () => {
      const id = await addApplication(a, OFFER_MADE, past());
      const res = await update(id, { status: WITHDRAWN });
      expect(res.errors).toBeUndefined();
      expect((await load(id)).status).toBe(WITHDRAWN);
    });
  });

  describe('extendApplicationOffer', () => {
    it('should move the deadline later and earlier, and set one where there was none', async () => {
      const id = await addApplication(a, OFFER_MADE, null);
      for (const days of [10, 2]) {
        const res = await extend(id, day(days));
        expect(res.errors).toBeUndefined();
        expect(res.data?.extendApplicationOffer.offerAcceptBy).toBe(day(days));
        const row = await load(id);
        expect(row.status).toBe(OFFER_MADE);
        expect(row.offerExpiresAt).toEqual(endOfInstituteDay(day(days), TZ));
        expect(row.updatedBy).toBe(a.userId);
      }
      expect(emit).not.toHaveBeenCalled();
    });

    it('should refuse an offer whose deadline passed', async () => {
      const id = await addApplication(a, OFFER_MADE, past());
      await refused(id, () => extend(id, day(5)), ErrorCode.OFFER_EXPIRED);
    });

    it.each([DOCUMENTS_VERIFIED, OFFER_ACCEPTED, EXPIRED])(
      'should refuse an application that is %s',
      async (status) => {
        const id = await addApplication(a, status, future());
        await refused(id, () => extend(id, day(5)), ErrorCode.INVALID_STATE_TRANSITION);
      },
    );

    it.each([
      ['yesterday', () => day(-1)],
      ['more than the limit', () => day(MAX_OFFER_VALIDITY_DAYS + 1)],
      ['a date with a time', () => `${day(3)}T10:00:00Z`],
    ])('should refuse %s', async (_label, acceptBy) => {
      const id = await addApplication(a, OFFER_MADE, future());
      await refused(id, () => extend(id, acceptBy()), ErrorCode.OFFER_DEADLINE_INVALID);
    });

    it('should refuse a teacher and a platform token', async () => {
      const id = await addApplication(a, OFFER_MADE, future());
      const teacher = await createTestTeacher(result.db, a.tenantId);
      const teacherToken = createInstituteToken({
        sub: teacher.userId,
        tenantId: a.tenantId,
        membershipId: teacher.membershipId,
        roleId: teacher.roleId,
      });
      try {
        await refused(id, () => extend(id, day(5), teacherToken), 'FORBIDDEN');
        const platform = createPlatformToken({
          sub: a.userId,
          membershipId: a.membershipId,
          roleId: a.roleId,
        });
        await refused(id, () => extend(id, day(5), platform), 'FORBIDDEN');
      } finally {
        await cleanupTestTeacher(result.db, teacher);
      }
    });
  });
});
