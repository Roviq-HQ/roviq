import type { LoggerService } from '@nestjs/common';
import {
  ADMISSION_APPLICATION_STATE_MACHINE,
  AdmissionApplicationStatus,
} from '@roviq/common-types';
import type { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import type { OfferExpiryRepository } from './offer-expiry.repository';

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
    const oldStatus = AdmissionApplicationStatus.OFFER_MADE;
    const newStatus = AdmissionApplicationStatus.EXPIRED;
    ADMISSION_APPLICATION_STATE_MACHINE.assertTransition(oldStatus, newStatus);

    const tenantIds = await this.repo.tenantsWithOverdueOffers(now);
    let expired = 0;
    let failed = 0;
    for (const tenantId of tenantIds) {
      try {
        const ids = await this.repo.expireOverdue(tenantId, now);
        for (const applicationId of ids) {
          this.eventBus.emit(EVENT_PATTERNS.APPLICATION.status_changed, {
            applicationId,
            oldStatus,
            newStatus,
            tenantId,
          });
        }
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
}
