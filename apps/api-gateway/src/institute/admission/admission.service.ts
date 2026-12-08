/** Admission service — enquiry CRM + application lifecycle (ROV-159). Queries live in AdmissionRepository. */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ADMISSION_APPLICATION_STATE_MACHINE,
  AdmissionApplicationStatus,
  BusinessException,
  calendarDaysBetween,
  EnquirySource,
  EnquiryStatus,
  ErrorCode,
  isCalendarDate,
  MAX_OFFER_VALIDITY_DAYS,
  REJECTION_REASON_MAX_LENGTH,
} from '@roviq/common-types';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { getRequestContext } from '@roviq/request-context';
import {
  Client as TemporalClient,
  Connection as TemporalConnection,
  WorkflowExecutionAlreadyStartedError,
} from '@temporalio/client';
import { endOfInstituteDay, instituteDayOf } from '../../common/timezone/index.ts';
import { OwnInstituteRepository } from '../management/repositories/own-institute.repository.ts';
import { capacityOverrideReason } from '../student/section-norms.ts';
import { AdmissionReadRepository } from './admission-read.repository.ts';
import type {
  CreateApplicationInput,
  UpdateApplicationInput,
} from './dto/create-application.input.ts';
import type { CreateEnquiryInput } from './dto/create-enquiry.input.ts';
import type { UpdateEnquiryInput } from './dto/update-enquiry.input.ts';
import type { ApplicationModel } from './models/application.model.ts';
import type { EnquiryModel } from './models/enquiry.model.ts';
import { AdmissionRepository } from './repositories/admission.repository.ts';
import type {
  ApplicationOfferState,
  ApplicationUpdate,
  EnquiryUpdate,
} from './repositories/types.ts';
import { STUDENT_ADMISSION_TASK_QUEUE } from './workflows/student-admission.types.ts';

@Injectable()
export class AdmissionService {
  private readonly logger = new Logger(AdmissionService.name);

  constructor(
    private readonly repository: AdmissionRepository,
    private readonly eventBus: EventBusService,
    private readonly readRepository: AdmissionReadRepository,
    private readonly config: ConfigService,
    private readonly ownInstitute: OwnInstituteRepository,
  ) {}

  private getTenantId(): string {
    const { tenantId } = getRequestContext();
    if (!tenantId) throw new Error('Tenant context is required');
    return tenantId;
  }

  private getUserId(): string {
    const { userId } = getRequestContext();
    if (!userId) throw new Error('User context is required');
    return userId;
  }

  // The checks below read caller-supplied ids under the caller's institute before they are
  // stored: the foreign keys accept any institute's row (ROV-293).
  private async assertAssignee(tenantId: string, userId: string | null | undefined) {
    if (userId && !(await this.repository.userIsMember(tenantId, userId))) {
      throw new BusinessException(
        ErrorCode.MEMBERSHIP_NOT_FOUND,
        'Assignee is not a member of this institute',
      );
    }
  }

  private async assertYearExists(tenantId: string, academicYearId: string) {
    const year = await this.repository.findAcademicYear(tenantId, academicYearId);
    if (!year) {
      throw new BusinessException(
        ErrorCode.ACADEMIC_YEAR_NOT_FOUND,
        `Academic year ${academicYearId} not found in this institute`,
      );
    }
    return year;
  }

  private async assertStandardExists(tenantId: string, standardId: string) {
    if (!(await this.repository.standardExists(tenantId, standardId))) {
      throw new BusinessException(
        ErrorCode.STANDARD_NOT_FOUND,
        `Standard ${standardId} not found in this institute`,
      );
    }
  }

  private async assertSectionOfStandard(tenantId: string, sectionId: string, standardId: string) {
    if (!(await this.repository.sectionInStandard(tenantId, sectionId, standardId))) {
      throw new BusinessException(
        ErrorCode.SECTION_NOT_FOUND,
        'Section not found in the class of this application',
      );
    }
  }

  // ══════════════════════════════════════════════════════════
  // ENQUIRY CRUD
  // ══════════════════════════════════════════════════════════

  async createEnquiry(input: CreateEnquiryInput): Promise<EnquiryModel & { isDuplicate: boolean }> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();

    if (input.academicYearId) await this.assertYearExists(tenantId, input.academicYearId);
    await this.assertAssignee(tenantId, input.assignedTo);

    // Auto-dedup: check for same phone + class combo
    const isDuplicate = await this.repository.hasDuplicateEnquiry(
      tenantId,
      input.parentPhone,
      input.classRequested,
    );

    const enquiry = await this.repository.createEnquiry(tenantId, actorId, {
      studentName: input.studentName,
      dateOfBirth: input.dateOfBirth ?? null,
      gender: input.gender ?? null,
      classRequested: input.classRequested,
      academicYearId: input.academicYearId ?? null,
      parentName: input.parentName,
      parentPhone: input.parentPhone,
      parentEmail: input.parentEmail ?? null,
      parentRelation: input.parentRelation,
      source: input.source ?? EnquirySource.WALK_IN,
      referredBy: input.referredBy ?? null,
      assignedTo: input.assignedTo ?? null,
      previousSchool: input.previousSchool ?? null,
      previousBoard: input.previousBoard ?? null,
      siblingInSchool: input.siblingInSchool ?? false,
      siblingAdmissionNo: input.siblingAdmissionNo ?? null,
      specialNeeds: input.specialNeeds ?? null,
      notes: input.notes ?? null,
      status: EnquiryStatus.NEW,
      followUpDate: input.followUpDate ?? null,
    });

    // Ids only: the message outlives the enquiry's own data. Subscribers load the row.
    this.eventBus.emit(EVENT_PATTERNS.ENQUIRY.created, {
      enquiryId: enquiry.id,
      tenantId,
      isDuplicate,
    });

    this.logger.log(`Enquiry created: ${enquiry.id} (duplicate: ${isDuplicate})`);

    return { ...enquiry, isDuplicate };
  }

  async updateEnquiry(id: string, input: UpdateEnquiryInput): Promise<EnquiryModel> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();

    if (input.assignedTo) {
      // The enquiry first, so a missing enquiry is the answer whoever the assignee is.
      if (!(await this.repository.findEnquiry(tenantId, id))) {
        throw new BusinessException(ErrorCode.ENQUIRY_NOT_FOUND, 'Enquiry not found');
      }
      await this.assertAssignee(tenantId, input.assignedTo);
    }

    const updates: EnquiryUpdate = { updatedBy: actorId };
    const fields = [
      'studentName',
      'classRequested',
      'parentName',
      'parentPhone',
      'parentEmail',
      'status',
      'followUpDate',
      'assignedTo',
      'notes',
      'source',
      'referredBy',
      'siblingInSchool',
      'siblingAdmissionNo',
      'specialNeeds',
    ] as const;
    for (const field of fields) {
      if (input[field] !== undefined) Object.assign(updates, { [field]: input[field] });
    }

    if (input.status === EnquiryStatus.CONTACTED || input.status === EnquiryStatus.CAMPUS_VISITED) {
      updates.lastContactedAt = new Date();
    }

    const result = await this.repository.updateEnquiry(tenantId, id, updates);
    if (result.kind === 'not_found') {
      throw new BusinessException(ErrorCode.ENQUIRY_NOT_FOUND, 'Enquiry not found');
    }
    if (result.kind === 'erased') {
      throw new BusinessException(ErrorCode.ENQUIRY_ERASED, 'An erased enquiry stays closed');
    }

    return result.row;
  }

  async convertEnquiryToApplication(
    enquiryId: string,
    standardId: string,
    academicYearId: string,
  ): Promise<ApplicationModel> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();

    // Load enquiry
    const enq = await this.repository.findEnquiry(tenantId, enquiryId);
    if (!enq) {
      throw new BusinessException(ErrorCode.ENQUIRY_NOT_FOUND, 'Enquiry not found');
    }

    if (enq.convertedToApplicationId) {
      throw new BusinessException(
        ErrorCode.ENQUIRY_ALREADY_CONVERTED,
        'Enquiry already converted to an application',
      );
    }

    await this.assertStandardExists(tenantId, standardId);
    await this.assertYearExists(tenantId, academicYearId);

    // Create application from enquiry data
    const formData = {
      studentName: enq.studentName,
      dateOfBirth: enq.dateOfBirth,
      gender: enq.gender,
      parentName: enq.parentName,
      parentPhone: enq.parentPhone,
      parentEmail: enq.parentEmail,
      parentRelation: enq.parentRelation,
      previousSchool: enq.previousSchool,
      previousBoard: enq.previousBoard,
      specialNeeds: enq.specialNeeds,
    };

    const result = await this.repository.convertEnquiry(tenantId, actorId, {
      enquiryId,
      application: {
        enquiryId,
        academicYearId,
        standardId,
        formData,
        status: AdmissionApplicationStatus.SUBMITTED,
        isRteApplication: false,
      },
      enquiryStatus: EnquiryStatus.APPLICATION_SUBMITTED,
    });

    if (result.kind === 'erased') {
      throw new BusinessException(
        ErrorCode.ENQUIRY_ERASED,
        'The details of this enquiry were erased; it cannot become an application',
      );
    }

    this.logger.log(`Enquiry ${enquiryId} converted to application ${result.row.id}`);
    return result.row;
  }

  // ══════════════════════════════════════════════════════════
  // APPLICATION CRUD
  // ══════════════════════════════════════════════════════════

  async createApplication(input: CreateApplicationInput): Promise<ApplicationModel> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();

    await this.assertStandardExists(tenantId, input.standardId);

    // Applications must target an ACTIVE academic year — admissions for
    // archived/completing years are not accepted, and planning years are not
    // yet open.
    const year = await this.assertYearExists(tenantId, input.academicYearId);
    if (!year.isActive) {
      throw new BusinessException(
        ErrorCode.ACADEMIC_YEAR_NOT_ACTIVE,
        `Academic year ${input.academicYearId} is not active — applications cannot be accepted`,
      );
    }

    if (input.enquiryId && !(await this.repository.findEnquiry(tenantId, input.enquiryId))) {
      throw new BusinessException(ErrorCode.ENQUIRY_NOT_FOUND, 'Enquiry not found');
    }
    if (input.sectionId) {
      await this.assertSectionOfStandard(tenantId, input.sectionId, input.standardId);
    }

    const application = await this.repository.createApplication(tenantId, actorId, {
      enquiryId: input.enquiryId ?? null,
      academicYearId: input.academicYearId,
      standardId: input.standardId,
      sectionId: input.sectionId ?? null,
      formData: input.formData,
      status: AdmissionApplicationStatus.SUBMITTED,
      isRteApplication: input.isRteApplication ?? false,
    });

    this.logger.log(`Application created: ${application.id}`);
    return application;
  }

  async getApplication(id: string): Promise<ApplicationModel> {
    return this.readRepository.getForMutation(id, this.getTenantId());
  }

  async updateApplication(id: string, input: UpdateApplicationInput): Promise<ApplicationModel> {
    // ENROLLED is written only by StudentAdmissionWorkflow, together with student_profile_id.
    if (input.status === AdmissionApplicationStatus.ENROLLED) {
      throw new BusinessException(
        ErrorCode.INVALID_STATE_TRANSITION,
        'Enrolment runs through approveApplication, not a direct status update',
      );
    }
    // EXPIRED is written only by the offer expiry job; staff end an offer early with WITHDRAWN.
    if (input.status === AdmissionApplicationStatus.EXPIRED) {
      throw new BusinessException(
        ErrorCode.INVALID_STATE_TRANSITION,
        'An offer expires by its deadline, not by a direct status update',
      );
    }
    return this.transitionApplication(id, input, {});
  }

  /** Moves the deadline of an offer that is still open, earlier or later. */
  async extendApplicationOffer(id: string, acceptBy: string): Promise<ApplicationModel> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();
    const now = new Date();

    const current = await this.findOfferState(tenantId, id);
    if (current.status !== AdmissionApplicationStatus.OFFER_MADE) {
      throw new BusinessException(
        ErrorCode.INVALID_STATE_TRANSITION,
        'Only an open offer has a deadline to move',
      );
    }
    this.assertOfferOpen(current, now);
    const offerExpiresAt = await this.resolveOfferDeadline(acceptBy, now);

    const updated = await this.repository.updateApplicationIfStatus(
      tenantId,
      id,
      AdmissionApplicationStatus.OFFER_MADE,
      { offerExpiresAt, updatedBy: actorId },
      now,
    );
    if (!updated) return this.refuseLostOffer(tenantId, id, now);

    this.logger.log(`Application ${id}: offer deadline moved`);
    return updated;
  }

  private async findOfferState(tenantId: string, id: string): Promise<ApplicationOfferState> {
    const state = await this.repository.findApplicationOfferState(tenantId, id);
    if (!state) {
      throw new BusinessException(ErrorCode.APPLICATION_NOT_FOUND, 'Application not found');
    }
    return state;
  }

  private offerDeadlinePassed(state: ApplicationOfferState, now: Date): boolean {
    return state.offerExpiresAt !== null && state.offerExpiresAt <= now;
  }

  private assertOfferOpen(state: ApplicationOfferState, now: Date): void {
    if (this.offerDeadlinePassed(state, now)) {
      throw new BusinessException(ErrorCode.OFFER_EXPIRED, 'The offer deadline has passed');
    }
  }

  /** The guarded write matched nothing: the offer expired meanwhile, or another writer moved it. */
  private async refuseLostOffer(tenantId: string, id: string, now: Date): Promise<never> {
    const state = await this.findOfferState(tenantId, id);
    if (
      state.status === AdmissionApplicationStatus.EXPIRED ||
      (state.status === AdmissionApplicationStatus.OFFER_MADE &&
        this.offerDeadlinePassed(state, now))
    ) {
      throw new BusinessException(ErrorCode.OFFER_EXPIRED, 'The offer deadline has passed');
    }
    throw new BusinessException(
      ErrorCode.CONCURRENT_MODIFICATION,
      'Application status changed while this update was in progress — reload and retry',
    );
  }

  /** The end of `acceptBy` in the institute's timezone; refuses a date that is not allowed. */
  private async resolveOfferDeadline(acceptBy: string | undefined, now: Date): Promise<Date> {
    const invalid = (message: string) =>
      new BusinessException(ErrorCode.OFFER_DEADLINE_INVALID, message);
    if (!acceptBy) throw invalid('An offer needs the last day it can be accepted');
    if (!isCalendarDate(acceptBy)) throw invalid('The offer deadline is not a YYYY-MM-DD date');

    const institute = await this.ownInstitute.find();
    if (!institute) {
      throw new BusinessException(ErrorCode.INSTITUTE_NOT_FOUND, 'Institute not found');
    }
    // Inclusive of both days, 0 when the deadline is before today.
    const days = calendarDaysBetween(instituteDayOf(now, institute), acceptBy);
    if (days === 0) throw invalid('The offer deadline is in the past');
    if (days > MAX_OFFER_VALIDITY_DAYS + 1) {
      throw invalid(`The offer deadline is more than ${MAX_OFFER_VALIDITY_DAYS} days ahead`);
    }
    return endOfInstituteDay(acceptBy, institute);
  }

  private async transitionApplication(
    id: string,
    input: UpdateApplicationInput,
    extra: { rejectionReason?: string | null },
  ): Promise<ApplicationModel> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();

    const now = new Date();
    const current = await this.findOfferState(tenantId, id);
    const oldStatus = current.status;

    ADMISSION_APPLICATION_STATE_MACHINE.assertTransition(oldStatus, input.status);

    const makesOffer = input.status === AdmissionApplicationStatus.OFFER_MADE;
    const acceptsOffer = input.status === AdmissionApplicationStatus.OFFER_ACCEPTED;
    // An empty text is a value that was sent; only null and undefined mean no deadline.
    if (!makesOffer && (input.offerAcceptBy ?? null) !== null) {
      throw new BusinessException(
        ErrorCode.OFFER_DEADLINE_INVALID,
        'Only an offer takes a deadline',
      );
    }
    const offerExpiresAt = makesOffer
      ? await this.resolveOfferDeadline(input.offerAcceptBy, now)
      : null;
    if (acceptsOffer) this.assertOfferOpen(current, now);

    const updates: ApplicationUpdate = {
      status: input.status,
      updatedBy: actorId,
    };

    if (input.sectionId) {
      const application = await this.getApplication(id);
      await this.assertSectionOfStandard(tenantId, input.sectionId, application.standardId);
    }
    if (input.sectionId !== undefined) updates.sectionId = input.sectionId;
    if (input.formData !== undefined) updates.formData = input.formData;
    if (input.testScore !== undefined) updates.testScore = input.testScore;
    if (input.interviewScore !== undefined) updates.interviewScore = input.interviewScore;
    if (input.meritRank !== undefined) updates.meritRank = input.meritRank;

    if (makesOffer) {
      updates.offeredAt = now;
      updates.offerExpiresAt = offerExpiresAt;
    }
    if (acceptsOffer) updates.offerAcceptedAt = now;
    if (input.status === AdmissionApplicationStatus.REJECTED) {
      updates.rejectedAt = now;
      updates.rejectionReason = extra.rejectionReason ?? null;
    }

    // Status predicate makes the transition atomic: a concurrent writer that
    // already moved the row leaves this UPDATE matching nothing. An accept also carries the
    // deadline, so it and the expiry job cannot both win.
    const updated = await this.repository.updateApplicationIfStatus(
      tenantId,
      id,
      oldStatus,
      updates,
      acceptsOffer ? now : undefined,
    );
    if (!updated && acceptsOffer) return this.refuseLostOffer(tenantId, id, now);
    if (!updated) {
      throw new BusinessException(
        ErrorCode.CONCURRENT_MODIFICATION,
        'Application status changed while this update was in progress — reload and retry',
      );
    }

    this.eventBus.emit(EVENT_PATTERNS.APPLICATION.status_changed, {
      applicationId: id,
      oldStatus,
      newStatus: input.status,
      tenantId,
    });

    this.logger.log(`Application ${id}: ${oldStatus} → ${input.status}`);
    return updated;
  }

  /**
   * Starts StudentAdmissionWorkflow and returns the application still FEE_PAID.
   * The workflow's `updateApplicationEnrolled` activity is the only writer of
   * ENROLLED — it sets status and `student_profile_id` together and publishes
   * `applicationStatusChanged` once the student exists.
   */
  async approveAndEnroll(
    id: string,
    sectionId?: string,
    overrideReason?: string | null,
  ): Promise<ApplicationModel> {
    const tenantId = this.getTenantId();
    const actorId = this.getUserId();

    let current = await this.getApplication(id);
    ADMISSION_APPLICATION_STATE_MACHINE.assertTransition(
      current.status as AdmissionApplicationStatus,
      AdmissionApplicationStatus.ENROLLED,
    );

    // student_academics.section_id is NOT NULL: without a section the workflow
    // would create a student with no class placement.
    const targetSectionId = sectionId ?? current.sectionId;
    if (!targetSectionId) {
      throw new BusinessException(
        ErrorCode.SECTION_REQUIRED,
        'Choose a section before enrolling this applicant',
      );
    }
    if (!(await this.repository.sectionInStandard(tenantId, targetSectionId, current.standardId))) {
      throw new BusinessException(
        ErrorCode.SECTION_STANDARD_MISMATCH,
        'Section does not belong to the class this application is for',
      );
    }
    // The approver is told now, while they can give a reason or choose another section. The
    // workflow applies the same rule again under the section's lock.
    const capacity = await this.repository.sectionCapacity(tenantId, targetSectionId);
    if (!capacity) {
      throw new BusinessException(
        ErrorCode.SECTION_STANDARD_MISMATCH,
        'Section does not belong to the class this application is for',
      );
    }
    const capacityOverride = capacityOverrideReason(capacity, overrideReason);

    if (targetSectionId !== current.sectionId) {
      const updated = await this.repository.updateApplicationIfStatus(
        tenantId,
        id,
        AdmissionApplicationStatus.FEE_PAID,
        { sectionId: targetSectionId, updatedBy: actorId },
      );
      if (!updated) {
        throw new BusinessException(
          ErrorCode.CONCURRENT_MODIFICATION,
          'Application status changed while this update was in progress — reload and retry',
        );
      }
      current = updated;
    }

    const address = this.config.get<string>('TEMPORAL_ADDRESS', 'localhost:7233');
    const connection = await TemporalConnection.connect({ address });
    const workflowId = `student-admission-${id}`;
    try {
      const client = new TemporalClient({ connection });
      await client.workflow.start('StudentAdmissionWorkflow', {
        taskQueue: STUDENT_ADMISSION_TASK_QUEUE,
        workflowId,
        workflowExecutionTimeout: '5 minutes',
        args: [{ applicationId: id, tenantId, actorId, overrideReason: capacityOverride }],
      });
      this.logger.log(`Started StudentAdmissionWorkflow: ${workflowId} for application ${id}`);
    } catch (err) {
      // Stable workflow ID per application: a repeat approval while the first
      // run is in flight joins it instead of starting a parallel enrolment.
      if (!(err instanceof WorkflowExecutionAlreadyStartedError)) throw err;
      this.logger.log(`StudentAdmissionWorkflow ${workflowId} already running — not restarted`);
    } finally {
      await connection.close();
    }

    return current;
  }

  async rejectApplication(id: string, reason?: string): Promise<ApplicationModel> {
    const rejectionReason = reason?.trim() || null;
    if (rejectionReason && rejectionReason.length > REJECTION_REASON_MAX_LENGTH) {
      throw new BusinessException(
        ErrorCode.VALIDATION_FAILED,
        `Rejection reason must be at most ${REJECTION_REASON_MAX_LENGTH} characters`,
      );
    }
    return this.transitionApplication(
      id,
      { status: AdmissionApplicationStatus.REJECTED },
      { rejectionReason },
    );
  }

  // ══════════════════════════════════════════════════════════
  // ADMISSION STATISTICS
  // ══════════════════════════════════════════════════════════
}
