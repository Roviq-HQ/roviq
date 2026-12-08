import type { CertificateTemplateType, InstituteContext } from '@roviq/common-types';
import type {
  CancelCertificateData,
  CertificateDetailsRow,
  CertificateListFilter,
  CertificateRoleRow,
  CertificateStudentRow,
  CertificateTemplateRow,
  CertificateTemplateSummaryRow,
  CertificateTemplateWrite,
  CreateIssuedCertificateData,
  IssuedCertificateRow,
  MarkCertificateIssuedData,
  RecordCertificateDecisionData,
  TemplateWriteResult,
} from './certificate.types.ts';

/** Access to `issued_certificates` and `certificate_templates` under the caller's institute. */
export abstract class CertificateRepository {
  abstract findTemplate(
    ctx: InstituteContext,
    templateId: string,
  ): Promise<CertificateTemplateRow | null>;
  /** The institute's templates by English name; only active ones unless `includeInactive`. */
  abstract listTemplates(
    ctx: InstituteContext,
    filter: { type?: CertificateTemplateType; includeInactive: boolean },
  ): Promise<CertificateTemplateSummaryRow[]>;
  abstract createTemplate(
    ctx: InstituteContext,
    data: CertificateTemplateWrite & { type: CertificateTemplateType },
  ): Promise<CertificateTemplateRow>;
  /** Writes only while the template is still at `version`. */
  abstract updateTemplate(
    ctx: InstituteContext,
    id: string,
    version: number,
    data: CertificateTemplateWrite,
  ): Promise<TemplateWriteResult>;
  abstract setTemplateActive(
    ctx: InstituteContext,
    id: string,
    version: number,
    isActive: boolean,
  ): Promise<TemplateWriteResult>;
  /** Every role of the institute, for choosing approvers. */
  abstract listRoles(ctx: InstituteContext): Promise<CertificateRoleRow[]>;
  /** The institute's own roles among `roleIds`; another institute's are not returned. */
  abstract findRoles(
    ctx: InstituteContext,
    roleIds: readonly string[],
  ): Promise<CertificateRoleRow[]>;
  abstract staffExists(ctx: InstituteContext, staffProfileId: string): Promise<boolean>;
  abstract findStudent(
    ctx: InstituteContext,
    studentProfileId: string,
  ): Promise<CertificateStudentRow | null>;
  /** Next `CERT/<TYPE>/NNNN` serial from the tenant sequence `cert_no:<TYPE>`. */
  abstract nextSerial(ctx: InstituteContext, certType: string): Promise<string>;
  abstract create(
    ctx: InstituteContext,
    data: CreateIssuedCertificateData,
  ): Promise<IssuedCertificateRow>;
  /** Null when the certificate does not exist or no longer has `fromStatus`. */
  abstract markIssued(
    ctx: InstituteContext,
    data: MarkCertificateIssuedData,
  ): Promise<IssuedCertificateRow | null>;
  /** False when the certificate changed since `version` was read. */
  abstract cancel(ctx: InstituteContext, data: CancelCertificateData): Promise<boolean>;
  /** False when the certificate changed since `version` was read. */
  abstract recordDecision(
    ctx: InstituteContext,
    data: RecordCertificateDecisionData,
  ): Promise<boolean>;
  abstract findById(ctx: InstituteContext, id: string): Promise<CertificateDetailsRow | null>;
  /**
   * Makes the rendered PENDING file READY and points the certificate at it, in one
   * transaction. False when the certificate already has a PDF.
   */
  abstract attachPdf(
    ctx: InstituteContext,
    data: { certificateId: string; fileId: string; actorId: string },
  ): Promise<boolean>;
  /** At most 50. */
  abstract list(
    ctx: InstituteContext,
    filter: CertificateListFilter,
  ): Promise<CertificateDetailsRow[]>;
}
