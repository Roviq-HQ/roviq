// ee/libs/database/src/seed/billing.ts

import type { DrizzleDB } from '@roviq/database';
import { SYSTEM_USER_ID } from '@roviq/database';
import { SEED_IDS } from '@roviq/database/seed';
import { invoices, plans, subscriptions } from '@roviq/ee-database';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

export async function seedBillingData(tx: DrizzleDB) {
  await tx
    .insert(plans)
    .values({
      id: SEED_IDS.PLAN_FREE,
      resellerId: SEED_IDS.RESELLER_DIRECT,
      name: { en: 'Free' },
      description: { en: 'Free tier for evaluation' },
      code: 'FREE',
      interval: 'MONTHLY',
      amount: 0n,
      currency: 'INR',
      entitlements: {
        maxStudents: 10,
        maxStaff: 5,
        maxStorageMb: 512,
        auditLogRetentionDays: 90,
        features: [],
      },
      ...BY,
    })
    .onConflictDoUpdate({ target: plans.id, set: { updatedAt: new Date() } });

  await tx
    .insert(plans)
    .values({
      id: SEED_IDS.PLAN_PRO,
      resellerId: SEED_IDS.RESELLER_DIRECT,
      name: { en: 'Pro' },
      description: { en: 'Professional plan for growing institutes' },
      code: 'PRO',
      interval: 'MONTHLY',
      amount: 99900n,
      currency: 'INR',
      entitlements: {
        maxStudents: 500,
        maxStaff: 50,
        maxStorageMb: 5120,
        auditLogRetentionDays: 365,
        features: ['advanced_timetable', 'bulk_sms'],
      },
      ...BY,
    })
    .onConflictDoUpdate({ target: plans.id, set: { updatedAt: new Date() } });
}

/** Billing of the e2e seed's second reseller: one plan, one live subscription, one unpaid invoice. */
export async function seedE2eBillingData(tx: DrizzleDB) {
  const now = new Date();
  const periodEnd = new Date(now);
  periodEnd.setMonth(periodEnd.getMonth() + 1);

  await tx
    .insert(plans)
    .values({
      id: SEED_IDS.PLAN_RESELLER_2,
      resellerId: SEED_IDS.RESELLER_2,
      name: { en: 'Sunrise Standard' },
      description: { en: 'E2E plan of the second reseller' },
      code: 'SUNRISE_STANDARD',
      interval: 'MONTHLY',
      amount: 100_000n,
      currency: 'INR',
      entitlements: {
        maxStudents: 100,
        maxStaff: 10,
        maxStorageMb: 1024,
        auditLogRetentionDays: 90,
        features: [],
      },
      ...BY,
    })
    .onConflictDoNothing();
  await tx
    .insert(subscriptions)
    .values({
      id: SEED_IDS.SUBSCRIPTION_INST3,
      tenantId: SEED_IDS.INSTITUTE_3,
      planId: SEED_IDS.PLAN_RESELLER_2,
      resellerId: SEED_IDS.RESELLER_2,
      status: 'ACTIVE',
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      ...BY,
    })
    .onConflictDoNothing();
  await tx
    .insert(invoices)
    .values({
      id: SEED_IDS.INVOICE_INST3,
      tenantId: SEED_IDS.INSTITUTE_3,
      subscriptionId: SEED_IDS.SUBSCRIPTION_INST3,
      resellerId: SEED_IDS.RESELLER_2,
      invoiceNumber: 'SUNRISE-SEED-0001',
      status: 'SENT',
      subtotalAmount: 100_000n,
      taxAmount: 18_000n,
      totalAmount: 118_000n,
      periodStart: now,
      periodEnd,
      issuedAt: now,
      dueAt: periodEnd,
      lineItems: [
        {
          description: 'Sunrise Standard',
          quantity: 1,
          unitAmountPaise: '100000',
          totalAmountPaise: '100000',
          taxRate: 18,
          taxAmountPaise: '18000',
        },
      ],
      ...BY,
    })
    .onConflictDoNothing();
}
