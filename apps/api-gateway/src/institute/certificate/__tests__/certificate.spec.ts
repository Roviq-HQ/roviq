/**
 * ROV-170 — Unit tests for CertificateService "other certificates" methods.
 *
 * Pure unit: the repositories are mocked, so no DB is touched. Covers findCertificateById,
 * listCertificates with a type filter, and the shape of the certificate requestCertificate creates.
 */
import type { ConfigService } from '@nestjs/config';
import {
  AcademicStatus,
  CertificateStatus,
  CertificateTemplateType,
  ErrorCode,
  type InstituteContext,
  TcStatus,
} from '@roviq/common-types';
import type { EventBusService } from '@roviq/event-bus';
import type { TemporalClientService } from '@roviq/temporal';
import { createMock } from '@roviq/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CertificateService } from '../certificate.service.ts';
import { CertificatePdfService } from '../certificate-pdf.service.ts';
import { CertificateRepository } from '../repositories/certificate.repository.ts';
import type {
  CertificateDetailsRow,
  CertificateStudentRow,
  CertificateTemplateRow,
} from '../repositories/certificate.types.ts';
import { TcRepository } from '../repositories/tc.repository.ts';
import type { TcDetailsRow } from '../repositories/tc.types.ts';

const ctx: InstituteContext = {
  _scope: 'institute',
  scope: 'institute',
  tenantId: 'tenant-1',
  userId: 'user-1',
  membershipId: 'membership-1',
  roleId: 'role-1',
  type: 'access',
};

function certificateRow(overrides: Partial<CertificateDetailsRow> = {}): CertificateDetailsRow {
  return {
    id: 'cert-1',
    tenantId: 'tenant-1',
    templateId: 'tpl-1',
    studentProfileId: null,
    staffProfileId: null,
    serialNumber: 'CERT/TRA/0001',
    status: CertificateStatus.ISSUED,
    certificateData: {},
    approvals: [],
    templateSnapshot: { name: { en: 'Transfer' }, templateContent: '', fields: [] },
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    pdfFileId: null,
    issuedDate: null,
    issuedBy: null,
    purpose: null,
    validUntil: null,
    createdAt: new Date('2026-04-01T00:00:00Z'),
    updatedAt: new Date('2026-04-01T00:00:00Z'),
    createdBy: 'user-1',
    updatedBy: 'user-1',
    deletedAt: null,
    deletedBy: null,
    version: 1,
    studentFirstName: null,
    studentLastName: null,
    studentAdmissionNumber: null,
    ...overrides,
  };
}

function tcDetailsRow(overrides: Partial<TcDetailsRow> = {}): TcDetailsRow {
  return {
    id: 'tc-1',
    studentProfileId: 'student-1',
    tcSerialNumber: 'TC-REQ-1',
    academicYearId: 'year-1',
    status: TcStatus.REQUESTED,
    reason: 'Family relocation',
    tcData: {
      studentName: 'Rajesh Kumar',
      motherName: null,
      fatherOrGuardianName: null,
      nationality: null,
      socialCategory: 'General',
      dateOfBirthFigures: null,
      dateOfBirthWords: null,
      whetherFailed: 'No',
      subjectsStudied: '',
      classLastStudied: null,
      lastExamResult: '',
      qualifiedForPromotion: '',
      feesPaidUpTo: '',
      feeConcession: '',
      nccScoutGuide: '',
      dateOfLeaving: null,
      reasonForLeaving: 'Family relocation',
      totalWorkingDays: '',
      totalPresentDays: '',
      generalConduct: '',
      remarks: '',
      dateOfIssue: null,
    },
    clearances: null,
    pdfFileId: null,
    verificationToken: null,
    issuedAt: null,
    admissionNumber: 'ADM-1',
    isDuplicate: false,
    originalTcId: null,
    isCounterSigned: null,
    createdAt: new Date('2026-04-01T00:00:00Z'),
    studentFirstName: { en: 'Rajesh' },
    studentLastName: { en: 'Kumar' },
    standardName: { en: 'Class 5' },
    departmentOrder: ['ACCOUNTS', 'LIBRARY'],
    ...overrides,
  };
}

describe('CertificateService (unit)', () => {
  let service: CertificateService;
  let certificates: CertificateRepository;
  let tcs: TcRepository;
  let pdfs: CertificatePdfService;
  let temporal: TemporalClientService;

  beforeEach(() => {
    certificates = createMock<CertificateRepository>();
    tcs = createMock<TcRepository>();
    pdfs = createMock<CertificatePdfService>();
    temporal = createMock<TemporalClientService>();
    const eventBus = createMock<EventBusService>({ emit: vi.fn() });
    const configValues: Record<string, string> = { TEMPORAL_TC_TASK_QUEUE: 'tc-issuance-test' };
    const config = createMock<ConfigService>({ get: vi.fn((key: string) => configValues[key]) });
    service = new CertificateService(tcs, certificates, eventBus, config, pdfs, temporal);
  });

  describe('requestTC', () => {
    const input = {
      studentProfileId: 'student-1',
      reason: 'Family relocation',
      academicYearId: 'year-1',
    };

    beforeEach(() => {
      vi.mocked(tcs.findStudentStatus).mockResolvedValue({
        academicStatus: AcademicStatus.ENROLLED,
      });
      vi.mocked(tcs.academicYearExists).mockResolvedValue(true);
      vi.mocked(tcs.createRequest).mockResolvedValue({ id: 'tc-1' });
      vi.mocked(tcs.findDetails).mockResolvedValue(tcDetailsRow());
      vi.mocked(pdfs.verificationUrl).mockReturnValue(null);
    });

    it('starts TCIssuanceWorkflow on the shared client with the TC id and the request', async () => {
      vi.mocked(temporal.startWorkflow).mockResolvedValue('run-1');

      await service.requestTC(ctx, input);

      expect(temporal.startWorkflow).toHaveBeenCalledTimes(1);
      expect(temporal.startWorkflow).toHaveBeenCalledWith('TCIssuanceWorkflow', {
        taskQueue: 'tc-issuance-test',
        workflowId: 'tc-issuance-tc-1',
        workflowExecutionTimeout: '7 days',
        args: [
          {
            tenantId: 'tenant-1',
            tcRegisterId: 'tc-1',
            studentProfileId: 'student-1',
            academicYearId: 'year-1',
            reason: 'Family relocation',
            requestedBy: 'user-1',
          },
        ],
      });
    });

    it('still returns the requested TC when the workflow cannot be started', async () => {
      vi.mocked(temporal.startWorkflow).mockRejectedValue(new Error('temporal unavailable'));

      const result = await service.requestTC(ctx, input);

      const { verificationToken: _token, departmentOrder: _order, ...rest } = tcDetailsRow();
      expect(result).toEqual({ ...rest, verificationUrl: null, clearances: [] });
      expect(tcs.findDetails).toHaveBeenCalledWith(ctx, 'tc-1');
    });
  });

  describe('findCertificateById', () => {
    it('returns the row the repository finds', async () => {
      const certRow = certificateRow();
      vi.mocked(certificates.findById).mockResolvedValue(certRow);

      vi.mocked(certificates.findRoles).mockResolvedValue([]);

      const result = await service.findCertificateById(ctx, 'cert-1');

      expect(result).toEqual({ ...certRow, approvals: [], awaitingCaller: false });
      expect(certificates.findById).toHaveBeenCalledWith(ctx, 'cert-1');
    });

    it('rejects when no row is returned', async () => {
      vi.mocked(certificates.findById).mockResolvedValue(null);

      await expect(service.findCertificateById(ctx, 'missing')).rejects.toThrow(/not found/i);
    });
  });

  describe('listCertificates', () => {
    it('returns rows for a type filter', async () => {
      const rows = [certificateRow()];
      vi.mocked(certificates.list).mockResolvedValue(rows);
      vi.mocked(certificates.findRoles).mockResolvedValue([]);

      const result = await service.listCertificates(ctx, {
        type: CertificateTemplateType.TRANSFER_CERTIFICATE,
      });

      expect(result).toEqual(rows.map((row) => ({ ...row, awaitingCaller: false })));
      expect(certificates.list).toHaveBeenCalledWith(ctx, {
        type: CertificateTemplateType.TRANSFER_CERTIFICATE,
      });
    });
  });

  describe('requestCertificate', () => {
    const template = (overrides: Partial<CertificateTemplateRow> = {}): CertificateTemplateRow => ({
      id: 'tpl-1',
      type: CertificateTemplateType.CHARACTER_CERTIFICATE,
      name: { en: 'Character' },
      templateContent: 'Certified that {{studentName}} is of good conduct. {{purpose}}',
      fieldsSchema: { fields: [] },
      approvalChain: [],
      isActive: true,
      version: 1,
      updatedAt: new Date('2026-04-01T00:00:00Z'),
      ...overrides,
    });
    const student: CertificateStudentRow = {
      membershipId: 'membership-7',
      admissionNumber: 'ADM-7',
      admissionDate: '2021-04-01',
      firstName: { en: 'Asha', hi: 'आशा' },
      lastName: { en: 'Verma' },
      dateOfBirth: '2015-04-02',
      fatherName: null,
      motherName: null,
      academic: null,
      attendance: { working: 0, present: 0 },
    };

    beforeEach(() => {
      vi.mocked(certificates.findRoles).mockResolvedValue([]);
      vi.mocked(tcs.findLetterhead).mockResolvedValue(null);
    });

    it('freezes the template and only the facts its text uses, with the caller as actor', async () => {
      vi.mocked(certificates.findTemplate).mockResolvedValue(template());
      vi.mocked(certificates.findStudent).mockResolvedValue(student);
      vi.mocked(certificates.nextSerial).mockResolvedValue('CERT/CHA/0001');
      vi.mocked(certificates.create).mockResolvedValue(certificateRow({ id: 'cert-new' }));
      vi.mocked(certificates.findById).mockResolvedValue(certificateRow({ id: 'cert-new' }));

      const result = await service.requestCertificate(ctx, {
        templateId: 'tpl-1',
        studentProfileId: 'student-7',
        purpose: 'Passport',
      });

      expect(result.id).toBe('cert-new');
      expect(certificates.nextSerial).toHaveBeenCalledWith(ctx, 'CHA');
      // No approval chain → status starts as draft. The tenant comes from ctx.
      expect(certificates.create).toHaveBeenCalledWith(ctx, {
        templateId: 'tpl-1',
        studentProfileId: 'student-7',
        staffProfileId: null,
        serialNumber: 'CERT/CHA/0001',
        status: CertificateStatus.DRAFT,
        certificateData: { studentName: 'Asha Verma', purpose: 'Passport' },
        approvals: [],
        templateSnapshot: {
          name: { en: 'Character' },
          templateContent: 'Certified that {{studentName}} is of good conduct. {{purpose}}',
          fields: [],
        },
        purpose: 'Passport',
        actorId: 'user-1',
      });
    });

    it('refuses a fact the text prints that the record lacks, before any serial is taken', async () => {
      vi.mocked(certificates.findTemplate).mockResolvedValue(
        template({ templateContent: '{{studentName}}, child of {{motherName}}.' }),
      );
      vi.mocked(certificates.findStudent).mockResolvedValue(student);

      await expect(
        service.requestCertificate(ctx, {
          templateId: 'tpl-1',
          studentProfileId: 'student-7',
          purpose: 'Passport',
        }),
      ).rejects.toMatchObject({ code: ErrorCode.CERTIFICATE_FACT_MISSING });
      expect(certificates.nextSerial).not.toHaveBeenCalled();
      expect(certificates.create).not.toHaveBeenCalled();
    });
  });
});
