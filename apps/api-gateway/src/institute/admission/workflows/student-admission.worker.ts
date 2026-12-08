import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DrizzleDB } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EMBEDDED_WORKER_RESTART_DELAY_MS, EmbeddedTemporalWorker } from '@roviq/temporal';
import { Client, Connection } from '@temporalio/client';
import { IdentityService } from '../../../auth/identity.service.ts';
import { OfferExpiryRepository } from '../offer-expiry.repository.ts';
import { OfferExpiry } from '../offer-expiry.ts';
import { createOfferExpiryActivities } from './offer-expiry.activities.ts';
import { ensureOfferExpirySchedule, OFFER_EXPIRY_SCHEDULE_ID } from './offer-expiry.schedule.ts';
import { createStudentAdmissionActivities } from './student-admission.activities.ts';
import { STUDENT_ADMISSION_TASK_QUEUE } from './student-admission.types.ts';
import { studentAdmissionWorkflowsPath } from './student-admission.workflows-path.ts';

/**
 * Runs StudentAdmissionWorkflow (ROV-159) in this gateway when STUDENT_ADMISSION_WORKER_ENABLED
 * is 'true'. Without it `approveApplication` starts a workflow that never runs and the
 * application never reaches ENROLLED. The same worker expires overdue offers every 15 minutes
 * (ROV-270) and keeps that schedule at the current spec.
 */
@Injectable()
export class StudentAdmissionWorkerService extends EmbeddedTemporalWorker {
  constructor(
    config: ConfigService,
    private readonly eventBus: EventBusService,
    private readonly identityService: IdentityService,
  ) {
    super(config, {
      flag: 'STUDENT_ADMISSION_WORKER_ENABLED',
      label: 'Student admission worker',
      taskQueue: STUDENT_ADMISSION_TASK_QUEUE,
      loggerName: StudentAdmissionWorkerService.name,
      restartDelayMs: EMBEDDED_WORKER_RESTART_DELAY_MS,
    });
  }

  protected createActivities(db: DrizzleDB) {
    const offerExpiry = new OfferExpiry(
      new OfferExpiryRepository(db),
      this.eventBus,
      new Logger(OfferExpiry.name),
    );
    return {
      ...createStudentAdmissionActivities(db, this.eventBus, this.identityService),
      ...createOfferExpiryActivities(offerExpiry),
    };
  }

  protected workflowsPath(): string {
    return studentAdmissionWorkflowsPath();
  }

  /** The worker keeps serving an existing schedule even when this one cannot be brought up to date. */
  protected override async afterStart(address: string): Promise<void> {
    try {
      await this.ensureSchedule(address);
    } catch (err) {
      this.logger.error(
        { err },
        `Offer expiry schedule ${OFFER_EXPIRY_SCHEDULE_ID} could not be created or updated`,
      );
    }
  }

  private async ensureSchedule(address: string): Promise<void> {
    const connection = await Connection.connect({ address });
    try {
      await ensureOfferExpirySchedule(new Client({ connection }).schedule, this.logger);
    } finally {
      await connection.close();
    }
  }
}
