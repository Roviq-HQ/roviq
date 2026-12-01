import { Inject, Injectable } from '@nestjs/common';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  i18nNameSearch,
  mapUniqueViolation,
  mkResellerCtx,
  softDelete,
  type UniqueViolationErrors,
  withReseller,
} from '@roviq/database';
import { PlanStatus } from '@roviq/ee-billing-types';
import { plans, plansLive, subscriptions } from '@roviq/ee-database';
import { getRequestContext } from '@roviq/request-context';
import { and, count, desc, eq, inArray, isNotNull, isNull, type SQL, sql } from 'drizzle-orm';
import { PLAN_COLUMNS, usedPlan } from './plan-usage';

// The service checks the code first; only a second create running at once gets here.
const PLAN_CODE_TAKEN: UniqueViolationErrors = {
  uq_plan_code_reseller: () =>
    new BusinessException(ErrorCode.PLAN_CODE_DUPLICATE, 'A plan with this code already exists'),
};

type PlanRow = typeof plans.$inferSelect;

/** Whether a list leaves deleted plans out, adds them, or holds nothing else. */
export type DeletedPlans = 'none' | 'included' | 'only';

export interface PlanListParams {
  statuses: PlanStatus[];
  deleted: DeletedPlans;
  first: number;
  after?: string;
}

export type PlanStatusChange =
  | { kind: 'ok'; plan: PlanRow }
  | { kind: 'not_found' }
  | { kind: 'already_there' };

export type PlanUpdate = { kind: 'ok'; plan: PlanRow } | { kind: 'not_found' } | { kind: 'stale' };

export type PlanDeletion = 'ok' | 'not_found' | 'has_history';

@Injectable()
export class PlanRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  private get userId(): string {
    return getRequestContext().userId;
  }

  async searchByName(resellerId: string, query: string) {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:plan'), async (tx) =>
      tx
        .select()
        .from(plansLive)
        .where(i18nNameSearch(plansLive.name, query))
        .orderBy(desc(plansLive.createdAt), desc(plansLive.id))
        .limit(20),
    );
  }

  async findById(resellerId: string, id: string) {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:plan'), async (tx) => {
      const [plan] = await tx.select().from(plansLive).where(eq(plansLive.id, id)).limit(1);
      return plan ?? null;
    });
  }

  async findByCode(resellerId: string, code: string) {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:plan'), async (tx) => {
      const [plan] = await tx.select().from(plansLive).where(eq(plansLive.code, code)).limit(1);
      return plan ?? null;
    });
  }

  async findByResellerId(resellerId: string, params: PlanListParams) {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:plan'), async (tx) => {
      const conditions: SQL[] = [inArray(plans.status, params.statuses)];
      if (params.deleted === 'none') conditions.push(isNull(plans.deletedAt));
      if (params.deleted === 'only') conditions.push(isNotNull(plans.deletedAt));

      if (params.after) {
        const [cursor] = await tx
          .select({ createdAt: plans.createdAt, id: plans.id })
          .from(plans) // allow-base-read: the cursor may be a deleted plan of the trash view
          .where(eq(plans.id, params.after))
          .limit(1);
        if (cursor) {
          conditions.push(
            sql`(${plans.createdAt}, ${plans.id}) < (${cursor.createdAt}, ${cursor.id})`,
          );
        }
      }

      const where = and(...conditions);
      const items = await tx
        .select(PLAN_COLUMNS)
        .from(plans) // allow-base-read: the trash view lists deleted plans; live ones are filtered above
        .where(where)
        .orderBy(desc(plans.createdAt), desc(plans.id))
        .limit(params.first);
      const [{ total }] = await tx
        .select({ total: count() })
        .from(plans) // allow-base-read: the trash view lists deleted plans; live ones are filtered above
        .where(where);

      return { items, totalCount: total };
    });
  }

  async create(resellerId: string, data: typeof plans.$inferInsert) {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:plan'), async (tx) => {
      const [plan] = await tx.insert(plans).values(data).returning();
      return plan;
    }).catch(mapUniqueViolation(PLAN_CODE_TAKEN));
  }

  async update(
    resellerId: string,
    id: string,
    data: Partial<typeof plans.$inferInsert>,
    expectedVersion: number,
  ): Promise<PlanUpdate> {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:plan'), async (tx) => {
      if (!(await lockPlan(tx, id))) return { kind: 'not_found' };
      const [plan] = await tx
        .update(plans)
        .set({
          ...data,
          version: expectedVersion + 1,
          updatedAt: new Date(),
          updatedBy: this.userId,
        })
        .where(and(eq(plans.id, id), eq(plans.version, expectedVersion)))
        .returning(PLAN_COLUMNS);
      return plan ? { kind: 'ok', plan } : { kind: 'stale' };
    });
  }

  /** ACTIVE → INACTIVE. Blocks new subscriptions but keeps existing ones. */
  archive(resellerId: string, id: string): Promise<PlanStatusChange> {
    return this.setStatus(resellerId, id, PlanStatus.INACTIVE);
  }

  /** INACTIVE → ACTIVE. Makes plan available for new subscriptions again. */
  restore(resellerId: string, id: string): Promise<PlanStatusChange> {
    return this.setStatus(resellerId, id, PlanStatus.ACTIVE);
  }

  /**
   * Refused for a plan any subscription has ever used. The row lock waits for a subscription that
   * is being made on the plan, and makes the next one wait (`lockAssignablePlan`).
   */
  async softDelete(resellerId: string, id: string): Promise<PlanDeletion> {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:plan'), async (tx) => {
      if (!(await lockPlan(tx, id))) return 'not_found';
      const [used] = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(usedPlan(id))
        .limit(1);
      if (used) return 'has_history';
      await softDelete(tx, plans, id);
      return 'ok';
    });
  }

  private setStatus(resellerId: string, id: string, status: PlanStatus): Promise<PlanStatusChange> {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:plan'), async (tx) => {
      const current = await lockPlan(tx, id);
      if (!current) return { kind: 'not_found' };
      if (current.status === status) return { kind: 'already_there' };
      const [plan] = await tx
        .update(plans)
        .set({ status, updatedAt: new Date(), updatedBy: this.userId })
        .where(eq(plans.id, id))
        .returning(PLAN_COLUMNS);
      return { kind: 'ok', plan };
    });
  }
}

async function lockPlan(tx: DrizzleDB, id: string) {
  const [plan] = await tx
    .select({ status: plans.status })
    .from(plans) // allow-base-read: a row lock needs the table, not the view
    .where(and(eq(plans.id, id), isNull(plans.deletedAt)))
    .for('update');
  return plan;
}
