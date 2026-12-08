import { Inject, Injectable } from '@nestjs/common';
import {
  CertificateStatus,
  type CertificateTemplateType,
  GuardianRelationship,
  type InstituteContext,
} from '@roviq/common-types';
import {
  academicYearsLive,
  certificateTemplates,
  certificateTemplatesLive,
  DRIZZLE_DB,
  type DrizzleDB,
  guardianProfilesLive,
  i18nDisplay,
  issuedCertificates,
  issuedCertificatesLive,
  rolesLive,
  sectionsLive,
  staffProfilesLive,
  standardsLive,
  studentAcademicsLive,
  studentGuardianLinksLive,
  studentProfilesLive,
  tenantSequences,
  tenantUserProfilesLive,
  withTenant,
} from '@roviq/database';
import { and, asc, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { markFilesReady } from '../../../files/file-attachment.ts';
import { CertificateRepository } from './certificate.repository.ts';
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
import { attendanceDays } from './student-academic-record.ts';

const TEMPLATE_COLUMNS = {
  id: certificateTemplatesLive.id,
  type: certificateTemplatesLive.type,
  name: certificateTemplatesLive.name,
  templateContent: certificateTemplatesLive.templateContent,
  fieldsSchema: certificateTemplatesLive.fieldsSchema,
  approvalChain: certificateTemplatesLive.approvalChain,
  isActive: certificateTemplatesLive.isActive,
  version: certificateTemplatesLive.version,
  updatedAt: certificateTemplatesLive.updatedAt,
};

const ROLE_COLUMNS = {
  id: rolesLive.id,
  name: rolesLive.name,
  abilities: rolesLive.abilities,
  status: rolesLive.status,
};

const TEMPLATE_RETURNING = {
  id: certificateTemplates.id,
  type: certificateTemplates.type,
  name: certificateTemplates.name,
  templateContent: certificateTemplates.templateContent,
  fieldsSchema: certificateTemplates.fieldsSchema,
  approvalChain: certificateTemplates.approvalChain,
  isActive: certificateTemplates.isActive,
  version: certificateTemplates.version,
  updatedAt: certificateTemplates.updatedAt,
};

@Injectable()
export class CertificateDrizzleRepository extends CertificateRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findTemplate(
    ctx: InstituteContext,
    templateId: string,
  ): Promise<CertificateTemplateRow | null> {
    const [row] = await withTenant(this.db, ctx, (tx) =>
      tx
        .select(TEMPLATE_COLUMNS)
        .from(certificateTemplatesLive)
        .where(eq(certificateTemplatesLive.id, templateId))
        .limit(1),
    );
    return row ?? null;
  }

  listTemplates(
    ctx: InstituteContext,
    filter: { type?: CertificateTemplateType; includeInactive: boolean },
  ): Promise<CertificateTemplateSummaryRow[]> {
    const conditions: SQL[] = [];
    if (!filter.includeInactive) conditions.push(eq(certificateTemplatesLive.isActive, true));
    if (filter.type) conditions.push(eq(certificateTemplatesLive.type, filter.type));
    return withTenant(this.db, ctx, (tx) =>
      tx
        .select({
          id: certificateTemplatesLive.id,
          type: certificateTemplatesLive.type,
          name: certificateTemplatesLive.name,
          isActive: certificateTemplatesLive.isActive,
        })
        .from(certificateTemplatesLive)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(
          asc(sql`${certificateTemplatesLive.name}->>'en'`),
          asc(certificateTemplatesLive.id),
        ),
    );
  }

  async createTemplate(
    ctx: InstituteContext,
    data: CertificateTemplateWrite & { type: CertificateTemplateType },
  ): Promise<CertificateTemplateRow> {
    const [row] = await withTenant(this.db, ctx, (tx) =>
      tx
        .insert(certificateTemplates)
        .values({
          tenantId: ctx.tenantId,
          type: data.type,
          name: data.name,
          templateContent: data.templateContent,
          fieldsSchema: { fields: data.fields },
          approvalChain: data.approvalChain,
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        })
        .returning(TEMPLATE_RETURNING),
    );
    if (!row) throw new Error('certificate_templates insert returned no row');
    return row;
  }

  updateTemplate(
    ctx: InstituteContext,
    id: string,
    version: number,
    data: CertificateTemplateWrite,
  ): Promise<TemplateWriteResult> {
    return this.writeTemplate(ctx, id, version, {
      name: data.name,
      templateContent: data.templateContent,
      fieldsSchema: { fields: data.fields },
      approvalChain: data.approvalChain,
    });
  }

  setTemplateActive(
    ctx: InstituteContext,
    id: string,
    version: number,
    isActive: boolean,
  ): Promise<TemplateWriteResult> {
    return this.writeTemplate(ctx, id, version, { isActive });
  }

  /** Not found, changed since `version` was read, or written. */
  private writeTemplate(
    ctx: InstituteContext,
    id: string,
    version: number,
    set: Partial<typeof certificateTemplates.$inferInsert>,
  ): Promise<TemplateWriteResult> {
    return withTenant(this.db, ctx, async (tx) => {
      const [current] = await tx
        .select({ version: certificateTemplatesLive.version })
        .from(certificateTemplatesLive)
        .where(eq(certificateTemplatesLive.id, id))
        .limit(1)
        .for('update');
      if (!current) return { kind: 'not_found' };
      if (current.version !== version) return { kind: 'conflict' };
      const [row] = await tx
        .update(certificateTemplates)
        .set({
          ...set,
          version: sql`${certificateTemplates.version} + 1`,
          updatedAt: new Date(),
          updatedBy: ctx.userId,
        })
        .where(and(eq(certificateTemplates.id, id), isNull(certificateTemplates.deletedAt)))
        .returning(TEMPLATE_RETURNING);
      return row ? { kind: 'ok', row } : { kind: 'not_found' };
    });
  }

  listRoles(ctx: InstituteContext): Promise<CertificateRoleRow[]> {
    return withTenant(this.db, ctx, (tx) =>
      tx
        .select(ROLE_COLUMNS)
        .from(rolesLive)
        .where(eq(rolesLive.scope, 'institute'))
        .orderBy(asc(sql`${rolesLive.name}->>'en'`), asc(rolesLive.id)),
    );
  }

  findRoles(ctx: InstituteContext, roleIds: readonly string[]): Promise<CertificateRoleRow[]> {
    if (roleIds.length === 0) return Promise.resolve([]);
    return withTenant(this.db, ctx, (tx) =>
      tx
        .select(ROLE_COLUMNS)
        .from(rolesLive)
        .where(and(inArray(rolesLive.id, [...roleIds]), eq(rolesLive.scope, 'institute'))),
    );
  }

  async staffExists(ctx: InstituteContext, staffProfileId: string): Promise<boolean> {
    const rows = await withTenant(this.db, ctx, (tx) =>
      tx
        .select({ id: staffProfilesLive.id })
        .from(staffProfilesLive)
        .where(eq(staffProfilesLive.id, staffProfileId))
        .limit(1),
    );
    return rows.length > 0;
  }

  async findStudent(
    ctx: InstituteContext,
    studentProfileId: string,
  ): Promise<CertificateStudentRow | null> {
    return withTenant(this.db, ctx, async (tx) => {
      const [student] = await tx
        .select({
          membershipId: studentProfilesLive.membershipId,
          admissionNumber: studentProfilesLive.admissionNumber,
          admissionDate: studentProfilesLive.admissionDate,
          firstName: tenantUserProfilesLive.firstName,
          lastName: tenantUserProfilesLive.lastName,
          dateOfBirth: tenantUserProfilesLive.dateOfBirth,
        })
        .from(studentProfilesLive)
        .leftJoin(
          tenantUserProfilesLive,
          and(
            eq(tenantUserProfilesLive.userId, studentProfilesLive.userId),
            eq(tenantUserProfilesLive.tenantId, studentProfilesLive.tenantId),
          ),
        )
        .where(eq(studentProfilesLive.id, studentProfileId))
        .limit(1);
      if (!student) return null;

      const guardians = await tx
        .select({
          relationship: studentGuardianLinksLive.relationship,
          firstName: tenantUserProfilesLive.firstName,
          lastName: tenantUserProfilesLive.lastName,
        })
        .from(studentGuardianLinksLive)
        .innerJoin(
          guardianProfilesLive,
          eq(studentGuardianLinksLive.guardianProfileId, guardianProfilesLive.id),
        )
        .innerJoin(
          tenantUserProfilesLive,
          and(
            eq(tenantUserProfilesLive.userId, guardianProfilesLive.userId),
            eq(tenantUserProfilesLive.tenantId, guardianProfilesLive.tenantId),
          ),
        )
        .where(eq(studentGuardianLinksLive.studentProfileId, studentProfileId))
        .orderBy(asc(studentGuardianLinksLive.createdAt), asc(studentGuardianLinksLive.id));
      // The first relationship in the list wins over the next, whatever order the links have.
      const nameOf = (relationships: readonly string[]) => {
        const link = relationships
          .map((relationship) => guardians.find((g) => g.relationship === relationship))
          .find((found) => found !== undefined);
        return link
          ? `${i18nDisplay(link.firstName)} ${i18nDisplay(link.lastName)}`.trim() || null
          : null;
      };

      const [academic] = await tx
        .select({
          academicYearId: studentAcademicsLive.academicYearId,
          academicYear: academicYearsLive.label,
          standardName: standardsLive.name,
          sectionName: sectionsLive.name,
          rollNumber: studentAcademicsLive.rollNumber,
        })
        .from(studentAcademicsLive)
        .innerJoin(academicYearsLive, eq(academicYearsLive.id, studentAcademicsLive.academicYearId))
        .leftJoin(standardsLive, eq(standardsLive.id, studentAcademicsLive.standardId))
        .leftJoin(sectionsLive, eq(sectionsLive.id, studentAcademicsLive.sectionId))
        .where(eq(studentAcademicsLive.studentProfileId, studentProfileId))
        .orderBy(desc(academicYearsLive.startDate))
        .limit(1);

      return {
        membershipId: student.membershipId,
        admissionNumber: student.admissionNumber,
        admissionDate: student.admissionDate,
        firstName: student.firstName,
        lastName: student.lastName,
        dateOfBirth: student.dateOfBirth,
        fatherName: nameOf([GuardianRelationship.FATHER, GuardianRelationship.LEGAL_GUARDIAN]),
        motherName: nameOf([GuardianRelationship.MOTHER]),
        academic: academic ?? null,
        attendance: academic
          ? await attendanceDays(tx, {
              membershipId: student.membershipId,
              academicYearId: academic.academicYearId,
            })
          : { working: 0, present: 0 },
      };
    });
  }

  nextSerial(ctx: InstituteContext, certType: string): Promise<string> {
    const sequenceName = `cert_no:${certType}`;
    return withTenant(this.db, ctx, async (tx) => {
      await tx
        .insert(tenantSequences)
        .values({
          tenantId: ctx.tenantId,
          sequenceName,
          currentValue: 0n,
          formatTemplate: `CERT/${certType}/{value:04d}`,
        })
        .onConflictDoNothing();

      const result = await tx.execute<{ next_val: string; formatted: string }>(
        sql`SELECT * FROM next_sequence_value(${ctx.tenantId}::uuid, ${sequenceName})`,
      );
      const row = result.rows[0];
      return row?.formatted || `CERT/${certType}/${row?.next_val}`;
    });
  }

  async create(
    ctx: InstituteContext,
    data: CreateIssuedCertificateData,
  ): Promise<IssuedCertificateRow> {
    const [row] = await withTenant(this.db, ctx, (tx) =>
      tx
        .insert(issuedCertificates)
        .values({
          tenantId: ctx.tenantId,
          templateId: data.templateId,
          studentProfileId: data.studentProfileId,
          staffProfileId: data.staffProfileId,
          serialNumber: data.serialNumber,
          status: data.status,
          certificateData: data.certificateData,
          approvals: data.approvals,
          templateSnapshot: data.templateSnapshot,
          purpose: data.purpose,
          createdBy: data.actorId,
          updatedBy: data.actorId,
        })
        .returning(),
    );
    if (!row) throw new Error('issued_certificates insert returned no row');
    return row;
  }

  async markIssued(
    ctx: InstituteContext,
    data: MarkCertificateIssuedData,
  ): Promise<IssuedCertificateRow | null> {
    const [row] = await withTenant(this.db, ctx, (tx) =>
      tx
        .update(issuedCertificates)
        .set({
          status: CertificateStatus.ISSUED,
          issuedDate: data.issuedDate,
          issuedBy: data.actorId,
          updatedBy: data.actorId,
          version: sql`${issuedCertificates.version} + 1`,
        })
        .where(
          and(
            eq(issuedCertificates.id, data.id),
            eq(issuedCertificates.status, data.fromStatus),
            isNull(issuedCertificates.deletedAt),
          ),
        )
        .returning(),
    );
    return row ?? null;
  }

  async cancel(ctx: InstituteContext, data: CancelCertificateData): Promise<boolean> {
    const rows = await withTenant(this.db, ctx, (tx) =>
      tx
        .update(issuedCertificates)
        .set({
          status: CertificateStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelledBy: data.actorId,
          cancelReason: data.reason,
          updatedBy: data.actorId,
          version: sql`${issuedCertificates.version} + 1`,
        })
        .where(
          and(
            eq(issuedCertificates.id, data.id),
            eq(issuedCertificates.version, data.version),
            eq(issuedCertificates.status, data.fromStatus),
            isNull(issuedCertificates.deletedAt),
          ),
        )
        .returning({ id: issuedCertificates.id }),
    );
    return rows.length > 0;
  }

  async recordDecision(
    ctx: InstituteContext,
    data: RecordCertificateDecisionData,
  ): Promise<boolean> {
    const rows = await withTenant(this.db, ctx, (tx) =>
      tx
        .update(issuedCertificates)
        .set({
          status: data.status,
          approvals: data.approvals,
          updatedBy: data.actorId,
          version: sql`${issuedCertificates.version} + 1`,
        })
        .where(
          and(
            eq(issuedCertificates.id, data.id),
            eq(issuedCertificates.version, data.version),
            eq(issuedCertificates.status, data.fromStatus),
            isNull(issuedCertificates.deletedAt),
          ),
        )
        .returning({ id: issuedCertificates.id }),
    );
    return rows.length > 0;
  }

  attachPdf(
    ctx: InstituteContext,
    data: { certificateId: string; fileId: string; actorId: string },
  ): Promise<boolean> {
    return withTenant(this.db, ctx, async (tx) => {
      const rows = await tx
        .update(issuedCertificates)
        .set({ pdfFileId: data.fileId, updatedBy: data.actorId })
        .where(
          and(eq(issuedCertificates.id, data.certificateId), isNull(issuedCertificates.pdfFileId)),
        )
        .returning({ id: issuedCertificates.id });
      if (rows.length === 0) return false;
      await markFilesReady(tx, {
        fileIds: [data.fileId],
        purpose: 'CERTIFICATE_PDF',
        userId: data.actorId,
      });
      return true;
    });
  }

  async findById(ctx: InstituteContext, id: string): Promise<CertificateDetailsRow | null> {
    const [row] = await withTenant(this.db, ctx, (tx) =>
      selectDetails(tx).where(eq(issuedCertificatesLive.id, id)).limit(1),
    );
    return row ?? null;
  }

  list(ctx: InstituteContext, filter: CertificateListFilter): Promise<CertificateDetailsRow[]> {
    return withTenant(this.db, ctx, async (tx) => {
      const conditions: SQL[] = [];
      if (filter.status) conditions.push(eq(issuedCertificatesLive.status, filter.status));
      if (filter.studentProfileId)
        conditions.push(eq(issuedCertificatesLive.studentProfileId, filter.studentProfileId));

      // Template ids first: Drizzle's `{ cert: view }` select shorthand does not accept views.
      if (filter.type) {
        const templateIds = await tx
          .select({ id: certificateTemplatesLive.id })
          .from(certificateTemplatesLive)
          .where(eq(certificateTemplatesLive.type, filter.type));
        if (templateIds.length === 0) return [];
        conditions.push(
          inArray(
            issuedCertificatesLive.templateId,
            templateIds.map((t) => t.id),
          ),
        );
      }

      const where = conditions.length > 0 ? and(...conditions) : undefined;
      return selectDetails(tx).where(where).limit(50);
    });
  }
}

/**
 * A certificate with its student's name and admission number. Left joins: a staff certificate
 * has no student, and a deleted student's profile is gone from the live views.
 */
function selectDetails(tx: DrizzleDB) {
  return tx
    .select({
      // Named one by one: `getColumns(view)` yields the base table's columns, which render
      // as "issued_certificates"."id" and fail outside the view.
      id: issuedCertificatesLive.id,
      tenantId: issuedCertificatesLive.tenantId,
      templateId: issuedCertificatesLive.templateId,
      studentProfileId: issuedCertificatesLive.studentProfileId,
      staffProfileId: issuedCertificatesLive.staffProfileId,
      serialNumber: issuedCertificatesLive.serialNumber,
      status: issuedCertificatesLive.status,
      certificateData: issuedCertificatesLive.certificateData,
      approvals: issuedCertificatesLive.approvals,
      templateSnapshot: issuedCertificatesLive.templateSnapshot,
      cancelledAt: issuedCertificatesLive.cancelledAt,
      cancelledBy: issuedCertificatesLive.cancelledBy,
      cancelReason: issuedCertificatesLive.cancelReason,
      pdfFileId: issuedCertificatesLive.pdfFileId,
      issuedDate: issuedCertificatesLive.issuedDate,
      issuedBy: issuedCertificatesLive.issuedBy,
      purpose: issuedCertificatesLive.purpose,
      validUntil: issuedCertificatesLive.validUntil,
      createdAt: issuedCertificatesLive.createdAt,
      updatedAt: issuedCertificatesLive.updatedAt,
      createdBy: issuedCertificatesLive.createdBy,
      updatedBy: issuedCertificatesLive.updatedBy,
      deletedAt: issuedCertificatesLive.deletedAt,
      deletedBy: issuedCertificatesLive.deletedBy,
      version: issuedCertificatesLive.version,
      studentFirstName: tenantUserProfilesLive.firstName,
      studentLastName: tenantUserProfilesLive.lastName,
      studentAdmissionNumber: studentProfilesLive.admissionNumber,
    })
    .from(issuedCertificatesLive)
    .leftJoin(
      studentProfilesLive,
      eq(studentProfilesLive.id, issuedCertificatesLive.studentProfileId),
    )
    .leftJoin(
      tenantUserProfilesLive,
      and(
        eq(tenantUserProfilesLive.userId, studentProfilesLive.userId),
        eq(tenantUserProfilesLive.tenantId, studentProfilesLive.tenantId),
      ),
    );
}
