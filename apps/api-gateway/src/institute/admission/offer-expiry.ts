import type { LoggerService } from '@nestjs/common';
import {
  ADMISSION_APPLICATION_STATE_MACHINE,
  AdmissionApplicationStatus,
} from '@roviq/common-types';
import type { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import type { OfferExpiryRepository } from './offer-expiry.repository.ts';

const OLD_STATUS = AdmissionApplicationStatus.OFFER_MADE;
const NEW_STATUS = AdmissionApplicationStatus.EXPIRED;

export interface OfferExpirySummary {
  expired: number;
  institutes: number;
}

/** Moves every open offer past its deadline to EXPIRED, one institute at a time. */
export class OfferExpiry {
  constructor(
    private readonly repo: OfferExpiryRepository,
    private readonly eventBus: EventBusService,
    private readonly logger: Pick<LoggerService, 'log' | 'error'>,
  ) {}

  async expireAll(now: Date): Promise<OfferExpirySummary> {
    ADMISSION_APPLICATION_STATE_MACHINE.assertTransition(OLD_STATUS, NEW_STATUS);

    const tenantIds = await this.repo.tenantsWithOverdueOffers(now);
    let expired = 0;
    let failed = 0;
    for (const tenantId of tenantIds) {
      try {
        const ids = await this.repo.expireOverdue(tenantId, now);
        // The rows are committed: a retry would not find them again, so a failed event stops
        // neither the institute's other events nor the job.
        for (const applicationId of ids) this.announce(tenantId, applicationId);
        expired += ids.length;
      } catch (err) {
        failed += 1;
        this.logger.error({ err, tenantId }, 'Expiring the offers of an institute failed');
      }
    }
    if (expired > 0) this.logger.log(`Expired ${expired} admission offers`);
    // The other institutes are done; failing the activity makes Temporal retry the rest.
    if (failed > 0) throw new Error(`Offer expiry failed for ${failed} institutes`);
    return { expired, institutes: tenantIds.length };
  }

  private announce(tenantId: string, applicationId: string): void {
    try {
      this.eventBus.emit(EVENT_PATTERNS.APPLICATION.status_changed, {
        applicationId,
        oldStatus: OLD_STATUS,
        newStatus: NEW_STATUS,
        tenantId,
      });
    } catch (err) {
      this.logger.error(
        { err, tenantId },
        `Application ${applicationId} expired, but its status event could not be sent`,
      );
    }
  }
}
