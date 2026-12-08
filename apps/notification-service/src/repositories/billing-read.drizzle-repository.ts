import { Inject, Injectable, Logger } from '@nestjs/common';
import { DefaultRoles } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  i18nDisplay,
  institutes,
  membershipsLive,
  mkAdminCtx,
  rolesLive,
  usersLive,
  withAdmin,
} from '@roviq/database';
import { plans, subscriptions } from '@roviq/ee-database';
import { and, asc, eq, sql } from 'drizzle-orm';
import { BillingReadRepository } from './billing-read.repository.ts';
import type { Recipient, SubscriptionDetails, UserIdRecord } from './types.ts';

@Injectable()
export class BillingReadDrizzleRepository extends BillingReadRepository {
  private readonly logger = new Logger(BillingReadDrizzleRepository.name);

  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findSubscriptionDetails(subscriptionId: string): Promise<SubscriptionDetails | null> {
    return withAdmin(this.db, mkAdminCtx('repository:billing-read'), async (tx) => {
      const result = await tx
        .select({
          subscriptionId: subscriptions.id,
          tenantId: subscriptions.tenantId,
          instituteName: institutes.name,
          planName: plans.name,
          planAmount: plans.amount,
          planCurrency: plans.currency,
          status: subscriptions.status,
        })
        .from(subscriptions)
        .innerJoin(plans, eq(subscriptions.planId, plans.id)) // allow-base-read: billing records keep their plan after it is deleted
        .innerJoin(institutes, eq(subscriptions.tenantId, institutes.id)) // allow-base-read: history rows keep the institute name after it is deleted
        .where(eq(subscriptions.id, subscriptionId))
        .limit(1);

      if (!result[0]) {
        this.logger.warn(`Subscription ${subscriptionId} not found for notification`);
        return null;
      }

      const row = result[0];
      return {
        subscriptionId: row.subscriptionId,
        instituteId: row.tenantId,
        instituteName: i18nDisplay(row.instituteName),
        planName: i18nDisplay(row.planName),
        planAmount: Number(row.planAmount),
        planCurrency: row.planCurrency,
        isLive: row.status === 'ACTIVE' || row.status === 'TRIALING',
      };
    });
  }

  async findPlatformAdminUser(): Promise<UserIdRecord | null> {
    return withAdmin(this.db, mkAdminCtx('repository:billing-read'), async (tx) => {
      const result = await tx
        .select({ id: usersLive.id })
        .from(usersLive)
        .where(eq(usersLive.username, 'admin'))
        .limit(1);

      return result[0] ?? null;
    });
  }

  async findInstituteAdmins(instituteId: string): Promise<Recipient[]> {
    return withAdmin(this.db, mkAdminCtx('repository:billing-read'), async (tx) =>
      tx
        .select({ userId: membershipsLive.userId, membershipId: membershipsLive.id })
        .from(membershipsLive)
        .innerJoin(rolesLive, eq(rolesLive.id, membershipsLive.roleId))
        .where(
          and(
            eq(membershipsLive.tenantId, instituteId),
            eq(membershipsLive.status, 'ACTIVE'),
            eq(rolesLive.tenantId, instituteId),
            sql`${rolesLive.name}->>'en' = ${DefaultRoles.InstituteAdmin}`,
          ),
        )
        .orderBy(asc(membershipsLive.createdAt), asc(membershipsLive.id)),
    );
  }
}
