/**
 * Certificate service (ROV-161).
 *
 * Handles TC requests/issuance, duplicate TCs, general certificate requests,
 * and Temporal workflow orchestration. Database access lives in the repositories;
 * every call runs under the caller's own institute context.
 */

import { randomBytes } from 'node:crypto';
import { subject } from '@casl/ability';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AcademicStatus,
  type AppAbility,
  BusinessException,
  CERTIFICATE_STATE_MACHINE,
  type CertificateApprovalRecord,
  CertificateStatus,
  type CertificateSystemField,
  type CertificateTemplateSnapshot,
  certificateParagraphs,
  certificatePlaceholders,
  ErrorCode,
  holdsTcClearanceDepartment,
  type InstituteContext,
  isCertificateSystemField,
  TC_CLEARANCE_DEPARTMENT_VALUES,
  TC_STATE_MACHINE,
  type TcClearanceDepartment,
  TcStatus,
} from '@roviq/common-types';
import type { ClearanceRecord, I18nContent, TcClearances } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { TemporalClientService } from '@roviq/temporal';
import { CertificatePdfService } from './certificate-pdf.service.ts';
import { dateToWords } from './date-words.ts';
import type { ClearanceEntryObject } from './models/tc.model.ts';
import { CertificateRepository } from './repositories/certificate.repository.ts';
import type {
  CertificateDetailsRow,
  CertificateListFilter,
  CertificateStudentRow,
  CertificateTemplateRow,
} from './repositories/certificate.types.ts';
import { TcRepository } from './repositories/tc.repository.ts';
import type {
  DeciderNameRow,
  LockedTcClearances,
  TcClearanceRequestRow,
  TcClearanceWrite,
  TcDetailsRow,
  TcListFilter,
  TcRow,
} from './repositories/tc.types.ts';
import {
  DEFAULT_TC_TASK_QUEUE,
  type TCDataPopulationInput,
  tcDataPopulationWorkflowId,
} from './workflows/tc-issuance.types.ts';

/** A TC as the API returns it: clearances as a list instead of the stored department map. */
export type TcRecord = Omit<
  TcDetailsRow,
  'clearances' | 'verificationToken' | 'departmentOrder'
> & {
  clearances: ClearanceEntryObject[];
  /** The public page the TC's QR code opens; null until issued. */
  verificationUrl: string | null;
};

/** A request on the clearance desk, its clearances as a list. */
export type TcClearanceRequestRecord = Omit<
  TcClearanceRequestRow,
  'clearances' | 'departmentOrder'
> & { clearances: ClearanceEntryObject[] };

/** A clearance decision as saved; a department role may not read the rest of the TC. */
export interface TcClearanceDecision {
  id: string;
  status: TcStatus;
  clearances: ClearanceEntryObject[];
}

type ClearanceChange = 'decide' | 'override';

/**
 * The write a clearance decision makes on a locked TC, or the refusal. The last department to
 * clear it moves it on to CLEARANCE_COMPLETE.
 */
function applyClearance(
  tc: LockedTcClearances,
  department: TcClearanceDepartment,
  decision: ClearanceRecord,
  change: ClearanceChange,
): TcClearanceWrite {
  if (tc.status !== TcStatus.CLEARANCE_PENDING) {
    throw new BusinessException(
      ErrorCode.TC_NOT_AWAITING_CLEARANCE,
      `A ${tc.status} TC waits for no department clearance`,
    );
  }
  const current = tc.clearances[department];
  if (!current) {
    throw new BusinessException(
      ErrorCode.TC_CLEARANCE_DEPARTMENT_NOT_ON_REQUEST,
      `This TC request does not ask ${department} to clear it`,
    );
  }
  if (change === 'override' && current.cleared) {
    throw new BusinessException(
      ErrorCode.TC_CLEARANCE_ALREADY_CLEARED,
      `${department} has already cleared this TC`,
    );
  }
  // The principal's override stands: a department decision would erase it.
  if (change === 'decide' && current.overridden === true) {
    throw new BusinessException(
      ErrorCode.TC_CLEARANCE_ALREADY_CLEARED,
      `The principal has already cleared ${department} for this TC`,
    );
  }
  const clearances: TcClearances = { ...tc.clearances, [department]: decision };
  const allCleared = Object.values(clearances).every((record) => record?.cleared === true);
  const status = allCleared ? TcStatus.CLEARANCE_COMPLETE : TcStatus.CLEARANCE_PENDING;
  if (status !== tc.status) TC_STATE_MACHINE.assertTransition(tc.status, status);
  return { clearances, status };
}

/** A certificate as it would print, the Roviq facts its text uses, and those the record lacks. */
export interface CertificatePreview {
  html: string;
  facts: Record<string, string>;
  missingFacts: string[];
}

/** An issued certificate as the API returns it: each approval step with its role's name. */
export type CertificateRecord = Omit<CertificateDetailsRow, 'approvals'> & {
  approvals: Array<CertificateApprovalRecord & { roleName: I18nContent | null }>;
  /** The certificate waits at a step of the caller's role. */
  awaitingCaller: boolean;
};

const todayIso = () => new Date().toISOString().split('T')[0];

/** `2026-11-21` → `21/11/2026`; anything else as it is. */
function printDate(value: string | null): string {
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
  return match ? `${match[3]}/${match[2]}/${match[1]}` : (value ?? '');
}

/** Resolve an i18nText value to one string (en → first → ''). */
function i18nDisplay(value: Record<string, string> | null): string {
  return value ? (value.en ?? Object.values(value)[0] ?? '') : '';
}

@Injectable()
export class CertificateService {
  private readonly logger = new Logger(CertificateService.name);

  constructor(
    private readonly tcs: TcRepository,
    private readonly certificates: CertificateRepository,
    private readonly eventBus: EventBusService,
    private readonly config: ConfigService,
    private readonly pdfs: CertificatePdfService,
    private readonly temporal: TemporalClientService,
  ) {}

  // ── TC Operations ──────────────────────────────────────

  /**
   * Request a Transfer Certificate for a student.
   * Creates tc_register row, starts Temporal TCIssuanceWorkflow.
   */
  async requestTC(
    ctx: InstituteContext,
    input: { studentProfileId: string; reason: string; academicYearId: string },
  ): Promise<TcRecord> {
    const student = await this.tcs.findStudentStatus(ctx, input.studentProfileId);
    if (!student)
      throw new BusinessException(ErrorCode.STUDENT_NOT_FOUND, 'Student profile not found');
    if (student.academicStatus !== AcademicStatus.ENROLLED) {
      throw new BusinessException(
        ErrorCode.STUDENT_NOT_ENROLLED,
        `Student must be enrolled to request TC (current: ${student.academicStatus})`,
      );
    }

    if (!(await this.tcs.academicYearExists(ctx, input.academicYearId))) {
      throw new BusinessException(ErrorCode.ACADEMIC_YEAR_NOT_FOUND, 'Academic year not found');
    }

    // Placeholder serial; the real one is assigned at issuance
    const tc = await this.tcs.createRequest(ctx, {
      studentProfileId: input.studentProfileId,
      academicYearId: input.academicYearId,
      reason: input.reason,
      tempSerial: `TC-REQ-${Date.now()}`,
      actorId: ctx.userId,
    });
    if (!tc) {
      throw new BusinessException(
        ErrorCode.TC_ALREADY_REQUESTED,
        'This student already has a transfer certificate request in progress',
      );
    }

    try {
      const taskQueue = this.config.get<string>('TEMPORAL_TC_TASK_QUEUE', DEFAULT_TC_TASK_QUEUE);
      await this.temporal.startWorkflow('TCIssuanceWorkflow', {
        taskQueue,
        workflowId: `tc-issuance-${tc.id}`,
        workflowExecutionTimeout: '7 days',
        args: [
          {
            tenantId: ctx.tenantId,
            tcRegisterId: tc.id,
            studentProfileId: input.studentProfileId,
            academicYearId: input.academicYearId,
            reason: input.reason,
            requestedBy: ctx.userId,
          },
        ],
      });
      this.logger.log(`TC workflow started: ${tc.id}`);
    } catch (err) {
      this.logger.warn({ err }, `Temporal workflow failed to start for TC ${tc.id}`);
    }

    return this.getTCDetails(ctx, tc.id);
  }

  /** Approve a TC (principal only via CASL) */
  async approveTC(ctx: InstituteContext, tcId: string): Promise<TcRecord> {
    await this.tcs.approve(ctx, tcId, ctx.userId);
    return this.getTCDetails(ctx, tcId);
  }

  /**
   * Reject a TC request with a reason: CANCELLED (the schema has no `rejected` status), with
   * the reason merged into `tc_data`. Once issued a TC cannot be rejected.
   */
  async rejectTC(ctx: InstituteContext, id: string, reason: string): Promise<TcRecord> {
    await this.tcs.cancel(
      ctx,
      id,
      {
        rejection_reason: reason,
        rejected_by: ctx.userId,
        rejected_at: new Date().toISOString(),
      },
      ctx.userId,
    );
    return this.getTCDetails(ctx, id);
  }

  /** Issue a TC (generates serial, updates student status); a duplicate gets `<original>-D<n>`. */
  async issueTC(ctx: InstituteContext, tcId: string): Promise<TcRecord> {
    const tc = await this.tcs.findById(ctx, tcId);
    if (!tc) throw new BusinessException(ErrorCode.TC_NOT_FOUND, 'TC not found');
    if (tc.isDuplicate) return this.issueDuplicateTC(ctx, tc);
    TC_STATE_MACHINE.assertTransition(tc.status, TcStatus.ISSUED);
    await this.pdfs.assertTcPrintable(ctx, tcId);

    const { serial: tcSerialNumber, fromStatus } = await this.tcs.issueOriginal(
      ctx,
      this.issueData(ctx, tc),
    );
    this.eventBus.emit(EVENT_PATTERNS.STUDENT.statusChanged, {
      studentProfileId: tc.studentProfileId,
      fromStatus,
      toStatus: AcademicStatus.TRANSFERRED_OUT,
      reason: null,
      tenantId: ctx.tenantId,
    });
    this.eventBus.emit(EVENT_PATTERNS.STUDENT.left, {
      studentProfileId: tc.studentProfileId,
      reason: AcademicStatus.TRANSFERRED_OUT,
      tcNumber: tcSerialNumber,
      tenantId: ctx.tenantId,
    });
    await this.renderTcPdf(ctx, tcId);
    this.eventBus.emit(EVENT_PATTERNS.TC.issued, {
      tcId,
      studentProfileId: tc.studentProfileId,
      tcSerialNumber,
      tenantId: ctx.tenantId,
      isDuplicate: false,
    });
    return this.getTCDetails(ctx, tcId);
  }

  /** The student already left with the original, so the profile is not touched. */
  private async issueDuplicateTC(ctx: InstituteContext, tc: TcRow): Promise<TcRecord> {
    TC_STATE_MACHINE.assertTransition(tc.status, TcStatus.DUPLICATE_ISSUED);
    await this.pdfs.assertTcPrintable(ctx, tc.id);
    const tcSerialNumber = await this.tcs.issueDuplicate(ctx, this.issueData(ctx, tc));
    await this.renderTcPdf(ctx, tc.id);
    this.eventBus.emit(EVENT_PATTERNS.TC.issued, {
      tcId: tc.id,
      studentProfileId: tc.studentProfileId,
      tcSerialNumber,
      tenantId: ctx.tenantId,
      // Consumers must not treat a duplicate as the student leaving.
      isDuplicate: true,
    });
    return this.getTCDetails(ctx, tc.id);
  }

  private issueData(ctx: InstituteContext, tc: TcRow) {
    return {
      tc,
      today: todayIso(),
      verificationToken: randomBytes(24).toString('base64url'),
      actorId: ctx.userId,
    };
  }

  /**
   * The TC is already issued when this runs, so a storage or render fault must not fail
   * the mutation: the TC keeps no PDF and `generateTCPdf` renders it later.
   */
  private async renderTcPdf(ctx: InstituteContext, tcId: string): Promise<void> {
    try {
      await this.pdfs.ensureTcPdf(ctx, tcId);
    } catch (error) {
      this.logger.error({ err: error }, `PDF of issued TC ${tcId} was not rendered`);
    }
  }

  /** Renders the PDF of an issued TC that has none (a failed render at issue). */
  async generateTCPdf(ctx: InstituteContext, tcId: string): Promise<TcRecord> {
    await this.pdfs.ensureTcPdf(ctx, tcId);
    return this.getTCDetails(ctx, tcId);
  }

  /** Renders the PDF of an issued certificate that has none. */
  async generateCertificatePdf(ctx: InstituteContext, certId: string): Promise<CertificateRecord> {
    await this.pdfs.ensureCertificatePdf(ctx, certId);
    return this.findCertificateById(ctx, certId);
  }

  /** Clearances are stored as a department map; the API lists them in the institute's order. */
  private async tcRecords(
    ctx: InstituteContext,
    rows: readonly TcDetailsRow[],
  ): Promise<TcRecord[]> {
    const names = await this.deciderNames(
      ctx,
      rows.map((row) => row.clearances),
    );
    return rows.map(({ clearances, verificationToken, departmentOrder, ...rest }) => ({
      ...rest,
      verificationUrl: this.pdfs.verificationUrl(verificationToken),
      clearances: clearanceList(clearances, departmentOrder, names),
    }));
  }

  private async deciderNames(
    ctx: InstituteContext,
    maps: ReadonlyArray<TcClearances | null>,
  ): Promise<ReadonlyMap<string, DeciderNameRow>> {
    const ids = new Set<string>();
    for (const map of maps) {
      for (const record of Object.values(map ?? {})) if (record?.by) ids.add(record.by);
    }
    if (ids.size === 0) return new Map();
    const rows = await this.tcs.findDeciderNames(ctx, [...ids]);
    return new Map(rows.map((row) => [row.userId, row]));
  }

  async getTCDetails(ctx: InstituteContext, tcId: string): Promise<TcRecord> {
    const row = await this.tcs.findDetails(ctx, tcId);
    if (!row) throw new BusinessException(ErrorCode.TC_NOT_FOUND, 'TC not found');
    const [record] = await this.tcRecords(ctx, [row]);
    return record;
  }

  async listTCs(ctx: InstituteContext, filter?: TcListFilter): Promise<TcRecord[]> {
    return this.tcRecords(ctx, await this.tcs.list(ctx, filter ?? {}));
  }

  // ── Department clearance (ROV-274) ─────────────────────

  /**
   * A department clears the student or puts the request on hold, with a note saying what is
   * pending. It may change its decision while the TC waits for clearance. The caller's rule
   * names the departments it decides for.
   */
  async recordTcClearance(
    ctx: InstituteContext,
    ability: AppAbility,
    input: {
      tcId: string;
      department: TcClearanceDepartment;
      cleared: boolean;
      note?: string | null;
    },
  ): Promise<TcClearanceDecision> {
    // A blanket rule sees the desk but does not decide: its holder uses the override, with a reason.
    if (
      !this.seesDeskOf(ctx, ability, input.department) ||
      !holdsTcClearanceDepartment(ability, input.department)
    ) {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        `Not allowed to decide the ${input.department} clearance`,
      );
    }
    const note = input.note?.trim();
    return this.writeClearance(
      ctx,
      input.tcId,
      input.department,
      {
        cleared: input.cleared,
        by: ctx.userId,
        at: new Date().toISOString(),
        ...(note ? { notes: note } : {}),
      },
      'decide',
    );
  }

  /**
   * The principal clears a department's entry in its place, with the written reason. Unpaid fees
   * never block a TC for good: this is always open to the principal.
   */
  async overrideTcClearance(
    ctx: InstituteContext,
    input: { tcId: string; department: TcClearanceDepartment; reason: string },
  ): Promise<TcRecord> {
    await this.writeClearance(
      ctx,
      input.tcId,
      input.department,
      {
        cleared: true,
        overridden: true,
        by: ctx.userId,
        at: new Date().toISOString(),
        notes: input.reason.trim(),
      },
      'override',
    );
    return this.getTCDetails(ctx, input.tcId);
  }

  /** Requests waiting for a department the caller decides for, optionally one of them. */
  async tcClearanceRequests(
    ctx: InstituteContext,
    ability: AppAbility,
    department?: TcClearanceDepartment,
  ): Promise<TcClearanceRequestRecord[]> {
    const mine = TC_CLEARANCE_DEPARTMENT_VALUES.filter(
      (candidate) =>
        (department === undefined || candidate === department) &&
        this.seesDeskOf(ctx, ability, candidate),
    );
    const rows = await this.tcs.listClearanceRequests(ctx, mine);
    const names = await this.deciderNames(
      ctx,
      rows.map((row) => row.clearances),
    );
    return rows.map(({ clearances, departmentOrder, ...rest }) => ({
      ...rest,
      clearances: clearanceList(clearances, departmentOrder, names),
    }));
  }

  private seesDeskOf(
    ctx: InstituteContext,
    ability: AppAbility,
    department: TcClearanceDepartment,
  ): boolean {
    return ability.can('update', subject('TcClearance', { tenantId: ctx.tenantId, department }));
  }

  private async writeClearance(
    ctx: InstituteContext,
    tcId: string,
    department: TcClearanceDepartment,
    decision: ClearanceRecord,
    change: ClearanceChange,
  ): Promise<TcClearanceDecision> {
    const written = await this.tcs.writeClearance(ctx, {
      tcId,
      actorId: ctx.userId,
      decide: (tc) => applyClearance(tc, department, decision, change),
    });
    if (!written) throw new BusinessException(ErrorCode.TC_NOT_FOUND, 'TC not found');
    if (written.status === TcStatus.CLEARANCE_COMPLETE) {
      await this.startDataPopulation({
        tenantId: ctx.tenantId,
        tcRegisterId: tcId,
        studentProfileId: written.studentProfileId,
      });
    }
    const names = await this.deciderNames(ctx, [written.clearances]);
    return {
      id: tcId,
      status: written.status,
      clearances: clearanceList(written.clearances, written.departmentOrder, names),
    };
  }

  /**
   * The decision is committed by now, so a Temporal fault does not fail the mutation. The id is
   * derived from the TC: a repeated start is refused by Temporal, not run twice.
   */
  private async startDataPopulation(input: TCDataPopulationInput): Promise<void> {
    try {
      await this.temporal.startWorkflowOnce('TCDataPopulationWorkflow', {
        taskQueue: this.config.get<string>('TEMPORAL_TC_TASK_QUEUE', DEFAULT_TC_TASK_QUEUE),
        workflowId: tcDataPopulationWorkflowId(input.tcRegisterId),
        workflowExecutionTimeout: '1 day',
        args: [input],
      });
    } catch (err) {
      this.logger.error({ err }, `TC data population failed to start for TC ${input.tcRegisterId}`);
    }
  }

  /**
   * Request duplicate TC (PRD §5.3): a new tc_register row with is_duplicate=true and
   * original_tc_id, skipping clearance.
   */
  async requestDuplicateTC(
    ctx: InstituteContext,
    input: { originalTcId: string; reason: string; duplicateFee?: bigint },
  ): Promise<TcRecord> {
    const original = await this.tcs.findById(ctx, input.originalTcId);
    if (!original) throw new BusinessException(ErrorCode.TC_NOT_FOUND, 'Original TC not found');
    // Only ISSUED may move to DUPLICATE_REQUESTED, so only an issued original is duplicated.
    TC_STATE_MACHINE.assertTransition(original.status, TcStatus.DUPLICATE_REQUESTED);

    const dup = await this.tcs.createDuplicateRequest(ctx, {
      original,
      reason: input.reason,
      duplicateFee: input.duplicateFee ?? null,
      tempSerial: `TC-DUP-${Date.now()}`,
      actorId: ctx.userId,
    });
    if (!dup) {
      throw new BusinessException(
        ErrorCode.TC_ALREADY_REQUESTED,
        'A duplicate of this transfer certificate is already requested',
      );
    }

    return this.getTCDetails(ctx, dup.id);
  }

  // ── Certificate Operations ─────────────────────────────

  /**
   * A certificate from a template. The template's name, text and fields are frozen on it, with
   * the Roviq facts its text uses and the typed values: what is approved is what prints. A
   * template with an approval chain starts it.
   */
  async requestCertificate(
    ctx: InstituteContext,
    input: {
      templateId: string;
      studentProfileId?: string;
      staffProfileId?: string;
      purpose: string;
      fieldValues?: ReadonlyArray<{ key: string; value: string }>;
    },
  ): Promise<CertificateRecord> {
    const template = await this.requireTemplate(ctx, input.templateId);
    if (!template.isActive)
      throw new BusinessException(
        ErrorCode.CERTIFICATE_TEMPLATE_INACTIVE,
        'Certificate template is deactivated',
      );

    let student: CertificateStudentRow | null = null;
    if (input.studentProfileId) {
      student = await this.certificates.findStudent(ctx, input.studentProfileId);
      // Before the serial is taken: the foreign key would accept another institute's student.
      if (!student) throw new BusinessException(ErrorCode.STUDENT_NOT_FOUND, 'Student not found');
    }
    if (input.staffProfileId && !(await this.certificates.staffExists(ctx, input.staffProfileId))) {
      throw new BusinessException(ErrorCode.STAFF_NOT_FOUND, 'Staff member not found');
    }
    const typed = this.typedValues(template, input.fieldValues ?? [], true);
    const { facts, missingFacts } = await this.factsUsed(ctx, template, student, input.purpose);
    if (missingFacts.length > 0) {
      throw new BusinessException(
        ErrorCode.CERTIFICATE_FACT_MISSING,
        `The record has no value for: ${missingFacts.join(', ')}`,
      );
    }

    const approvals: CertificateApprovalRecord[] = template.approvalChain.map((step) => ({
      roleId: step.roleId,
      decision: null,
      decidedBy: null,
      decidedAt: null,
      reason: null,
    }));
    const status =
      approvals.length > 0 ? CertificateStatus.PENDING_APPROVAL : CertificateStatus.DRAFT;

    const serialNumber = await this.certificates.nextSerial(
      ctx,
      template.type.toUpperCase().slice(0, 3),
    );

    const created = await this.certificates.create(ctx, {
      templateId: input.templateId,
      studentProfileId: input.studentProfileId ?? null,
      staffProfileId: input.staffProfileId ?? null,
      serialNumber,
      status,
      certificateData: { ...facts, ...typed },
      approvals,
      templateSnapshot: snapshotOf(template),
      purpose: input.purpose,
      actorId: ctx.userId,
    });
    return this.findCertificateById(ctx, created.id);
  }

  /** The caller's role signs off the step the certificate waits at; the last one approves it. */
  async approveCertificate(ctx: InstituteContext, certId: string): Promise<CertificateRecord> {
    return this.decide(ctx, certId, { decision: 'APPROVED', reason: null });
  }

  /** The caller's role refuses the certificate at its step; it is cancelled with the reason. */
  async rejectCertificate(
    ctx: InstituteContext,
    certId: string,
    reason: string,
  ): Promise<CertificateRecord> {
    return this.decide(ctx, certId, { decision: 'REJECTED', reason: reason.trim() });
  }

  /** An institute admin withdraws a certificate before it is issued, with the reason. */
  async cancelCertificate(
    ctx: InstituteContext,
    certId: string,
    reason: string,
  ): Promise<CertificateRecord> {
    const certificate = await this.certificates.findById(ctx, certId);
    if (!certificate)
      throw new BusinessException(ErrorCode.CERTIFICATE_NOT_FOUND, 'Certificate not found');
    CERTIFICATE_STATE_MACHINE.assertTransition(certificate.status, CertificateStatus.CANCELLED);
    const written = await this.certificates.cancel(ctx, {
      id: certId,
      version: certificate.version,
      fromStatus: certificate.status,
      reason: reason.trim(),
      actorId: ctx.userId,
    });
    if (!written) {
      throw new BusinessException(
        ErrorCode.CONCURRENT_MODIFICATION,
        'The certificate was changed by someone else; reload it',
      );
    }
    return this.findCertificateById(ctx, certId);
  }

  private async decide(
    ctx: InstituteContext,
    certId: string,
    choice: { decision: 'APPROVED' | 'REJECTED'; reason: string | null },
  ): Promise<CertificateRecord> {
    // A sign-off is the person's own: never from a session acting as them.
    if (ctx.isImpersonated) {
      throw new BusinessException(
        ErrorCode.CERTIFICATE_DECISION_NEEDS_OWN_SESSION,
        'A certificate is approved or rejected only in your own session',
      );
    }
    const certificate = await this.certificates.findById(ctx, certId);
    if (!certificate)
      throw new BusinessException(ErrorCode.CERTIFICATE_NOT_FOUND, 'Certificate not found');
    const step = certificate.approvals.findIndex((a) => a.decision === null);
    if (certificate.status !== CertificateStatus.PENDING_APPROVAL || step < 0) {
      throw new BusinessException(
        ErrorCode.INVALID_STATE_TRANSITION,
        `A ${certificate.status} certificate waits for no approval`,
      );
    }
    const lastStep = step === certificate.approvals.length - 1;
    const next =
      choice.decision === 'REJECTED'
        ? CertificateStatus.CANCELLED
        : lastStep
          ? CertificateStatus.APPROVED
          : CertificateStatus.PENDING_APPROVAL;
    CERTIFICATE_STATE_MACHINE.assertTransition(certificate.status, next);
    if (certificate.approvals[step].roleId !== ctx.roleId) {
      throw new BusinessException(
        ErrorCode.CERTIFICATE_APPROVAL_NOT_YOURS,
        'The certificate waits for the approval of another role',
      );
    }
    if (choice.decision === 'APPROVED' && certificate.createdBy === ctx.userId) {
      throw new BusinessException(
        ErrorCode.CERTIFICATE_SELF_APPROVAL,
        'The person who requested a certificate does not approve it',
      );
    }

    const approvals = certificate.approvals.map((record, index) =>
      index === step
        ? {
            ...record,
            decision: choice.decision,
            decidedBy: ctx.userId,
            decidedAt: new Date().toISOString(),
            reason: choice.reason,
          }
        : record,
    );
    const written = await this.certificates.recordDecision(ctx, {
      id: certId,
      version: certificate.version,
      fromStatus: CertificateStatus.PENDING_APPROVAL,
      status: next,
      approvals,
      actorId: ctx.userId,
    });
    if (!written) {
      throw new BusinessException(
        ErrorCode.CONCURRENT_MODIFICATION,
        'The certificate was decided by someone else; reload it',
      );
    }
    return this.findCertificateById(ctx, certId);
  }

  async issueCertificate(ctx: InstituteContext, certId: string): Promise<CertificateRecord> {
    const certificate = await this.certificates.findById(ctx, certId);
    if (!certificate)
      throw new BusinessException(ErrorCode.CERTIFICATE_NOT_FOUND, 'Certificate not found');
    // A certificate with an approval chain is issued only once every step approved it.
    CERTIFICATE_STATE_MACHINE.assertTransition(certificate.status, CertificateStatus.ISSUED);
    await this.pdfs.assertCertificatePrintable(ctx, certId);
    const issued = await this.certificates.markIssued(ctx, {
      id: certId,
      fromStatus: certificate.status,
      issuedDate: todayIso(),
      actorId: ctx.userId,
    });
    if (!issued)
      throw new BusinessException(
        ErrorCode.CONCURRENT_MODIFICATION,
        'The certificate was changed by someone else; reload it',
      );
    try {
      await this.pdfs.ensureCertificatePdf(ctx, certId);
    } catch (error) {
      this.logger.error({ err: error }, `PDF of issued certificate ${certId} was not rendered`);
    }

    const template = await this.certificates.findTemplate(ctx, issued.templateId);
    this.eventBus.emit(EVENT_PATTERNS.CERTIFICATE.generated, {
      certificateId: certId,
      type: template?.type ?? 'unknown',
      tenantId: ctx.tenantId,
    });

    return this.findCertificateById(ctx, certId);
  }

  async findCertificateById(ctx: InstituteContext, id: string): Promise<CertificateRecord> {
    const row = await this.certificates.findById(ctx, id);
    if (!row) throw new BusinessException(ErrorCode.CERTIFICATE_NOT_FOUND, 'Certificate not found');
    const [record] = await this.records(ctx, [row]);
    return record;
  }

  async listCertificates(
    ctx: InstituteContext,
    filter?: CertificateListFilter,
  ): Promise<CertificateRecord[]> {
    return this.records(ctx, await this.certificates.list(ctx, filter ?? {}));
  }

  /** Placeholder names in the template's text, Roviq's and its own, in order. */
  async getCertificateTemplateFields(ctx: InstituteContext, templateId: string): Promise<string[]> {
    const template = await this.requireTemplate(ctx, templateId);
    return certificatePlaceholders(template.templateContent ?? '');
  }

  /**
   * The certificate as it would print for a student, as an HTML page for an `<iframe srcdoc>`,
   * with the Roviq facts its text uses and those the record lacks. Every value is escaped; a
   * missing fact shows as a marked gap. Writes nothing.
   */
  async previewCertificate(
    ctx: InstituteContext,
    input: {
      templateId: string;
      studentProfileId: string;
      purpose?: string;
      fieldValues?: ReadonlyArray<{ key: string; value: string }>;
    },
  ): Promise<CertificatePreview> {
    const template = await this.requireTemplate(ctx, input.templateId);
    const student = await this.certificates.findStudent(ctx, input.studentProfileId);
    if (!student) throw new BusinessException(ErrorCode.STUDENT_NOT_FOUND, 'Student not found');

    const { facts, missingFacts } = await this.factsUsed(
      ctx,
      template,
      student,
      input.purpose ?? '',
    );
    const marked = Object.fromEntries(missingFacts.map((key) => [key, `[${key}: not recorded]`]));
    const values = {
      ...facts,
      ...marked,
      ...this.typedValues(template, input.fieldValues ?? [], false),
    };
    const title = escapeHtml(i18nDisplay(template.name));
    const body = certificateParagraphs(template.templateContent ?? '', values)
      .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
      .join('\n');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;padding:24px;line-height:1.5;color:#0f172a}
h1{font-size:20px;margin:0 0 16px;text-align:center}p{margin:8px 0}</style></head><body><h1>${title}</h1>${body}</body></html>`;
    return { html, facts, missingFacts };
  }

  private async requireTemplate(
    ctx: InstituteContext,
    templateId: string,
  ): Promise<CertificateTemplateRow> {
    const template = await this.certificates.findTemplate(ctx, templateId);
    if (!template)
      throw new BusinessException(
        ErrorCode.CERTIFICATE_TEMPLATE_NOT_FOUND,
        'Certificate template not found',
      );
    return template;
  }

  /**
   * The values typed for the template's own fields, trimmed. A key the template does not have
   * is refused; with `requireAll` an empty required field is too.
   */
  private typedValues(
    template: CertificateTemplateRow,
    values: ReadonlyArray<{ key: string; value: string }>,
    requireAll: boolean,
  ): Record<string, string> {
    const fields = template.fieldsSchema.fields ?? [];
    const out: Record<string, string> = {};
    for (const { key, value } of values) {
      if (!fields.some((field) => field.key === key)) {
        throw new BusinessException(
          ErrorCode.CERTIFICATE_TEMPLATE_FIELD_INVALID,
          `The template has no field "${key}"`,
        );
      }
      out[key] = value.trim();
    }
    if (requireAll) {
      const missing = fields.filter((field) => field.required && !out[field.key]);
      if (missing.length > 0) {
        throw new BusinessException(
          ErrorCode.CERTIFICATE_FIELD_REQUIRED,
          `Fill in: ${missing.map((field) => field.key).join(', ')}`,
        );
      }
    }
    return out;
  }

  /** Only the Roviq facts the template's text uses, and which of them the record lacks. */
  private async factsUsed(
    ctx: InstituteContext,
    template: CertificateTemplateRow,
    student: CertificateStudentRow | null,
    purpose: string,
  ): Promise<{ facts: Record<string, string>; missingFacts: string[] }> {
    const used = certificatePlaceholders(template.templateContent ?? '').filter(
      isCertificateSystemField,
    );
    if (used.length === 0) return { facts: {}, missingFacts: [] };
    const all = await this.systemValues(ctx, student, purpose);
    const facts = Object.fromEntries(used.map((key) => [key, all[key]]));
    // The purpose is typed with the request, not read from the record.
    return { facts, missingFacts: used.filter((key) => key !== 'purpose' && !all[key]) };
  }

  /** Roviq's own facts, as printed: English names, dates as DD/MM/YYYY. */
  private async systemValues(
    ctx: InstituteContext,
    student: CertificateStudentRow | null,
    purpose: string,
  ): Promise<Record<CertificateSystemField, string>> {
    const letterhead = await this.tcs.findLetterhead(ctx);
    const firstName = student ? i18nDisplay(student.firstName) : '';
    const lastName = student ? i18nDisplay(student.lastName) : '';
    const academic = student?.academic ?? null;
    const attendance = student?.attendance ?? { working: 0, present: 0 };
    return {
      studentName: `${firstName} ${lastName}`.trim(),
      firstName,
      lastName,
      fatherName: student?.fatherName ?? '',
      motherName: student?.motherName ?? '',
      dateOfBirth: printDate(student?.dateOfBirth ?? null),
      dateOfBirthInWords: student?.dateOfBirth ? dateToWords(student.dateOfBirth) : '',
      admissionNumber: student?.admissionNumber ?? '',
      admissionDate: printDate(student?.admissionDate ?? null),
      rollNumber: academic?.rollNumber ?? '',
      class: academic ? i18nDisplay(academic.standardName) : '',
      section: academic ? i18nDisplay(academic.sectionName) : '',
      academicYear: academic?.academicYear ?? '',
      workingDays: attendance.working > 0 ? String(attendance.working) : '',
      presentDays: attendance.working > 0 ? String(attendance.present) : '',
      attendancePercentage:
        attendance.working > 0
          ? `${((attendance.present / attendance.working) * 100).toFixed(1)}%`
          : '',
      instituteName: letterhead ? i18nDisplay(letterhead.name) : '',
      dateOfIssue: printDate(todayIso() ?? null),
      purpose: purpose.trim(),
    };
  }

  /** Each approval step with its role's name, and whether the caller decides the open one. */
  private async records(
    ctx: InstituteContext,
    rows: readonly CertificateDetailsRow[],
  ): Promise<CertificateRecord[]> {
    const roleIds = [...new Set(rows.flatMap((row) => row.approvals.map((a) => a.roleId)))];
    const roles = await this.certificates.findRoles(ctx, roleIds);
    return rows.map((row) => {
      const open = row.approvals.find((a) => a.decision === null);
      return {
        ...row,
        approvals: row.approvals.map((a) => ({
          ...a,
          roleName: roles.find((role) => role.id === a.roleId)?.name ?? null,
        })),
        awaitingCaller:
          row.status === CertificateStatus.PENDING_APPROVAL &&
          open?.roleId === ctx.roleId &&
          row.createdBy !== ctx.userId &&
          !ctx.isImpersonated,
      };
    });
  }
}

/**
 * The departments of a request in the institute's order today; one it no longer asks comes after,
 * in the enum's order. A stored key outside the enum is not shown.
 */
function clearanceList(
  clearances: TcClearances | null,
  order: readonly TcClearanceDepartment[] | null,
  names: ReadonlyMap<string, DeciderNameRow>,
): ClearanceEntryObject[] {
  const configured = order ?? [];
  const ordered = [
    ...configured,
    ...TC_CLEARANCE_DEPARTMENT_VALUES.filter((department) => !configured.includes(department)),
  ];
  return ordered.flatMap((department) => {
    const record = clearances?.[department];
    if (!record) return [];
    const name = record.by ? names.get(record.by) : undefined;
    return [
      {
        department,
        cleared: record.cleared,
        decided: Boolean(record.by),
        overridden: record.overridden === true,
        by: record.by ?? null,
        byFirstName: name?.firstName ?? null,
        byLastName: name?.lastName ?? null,
        at: record.at ?? null,
        notes: record.notes ?? null,
      },
    ];
  });
}

/** The template as it stands now, to freeze on a certificate requested from it. */
function snapshotOf(template: CertificateTemplateRow): CertificateTemplateSnapshot {
  return {
    name: template.name,
    templateContent: template.templateContent ?? '',
    fields: template.fieldsSchema.fields ?? [],
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
