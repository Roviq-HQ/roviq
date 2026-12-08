import { Inject, Injectable } from '@nestjs/common';
import { AffiliationStatus, BusinessException, ErrorCode } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  instituteAffiliationsLive,
  mkInstituteCtx,
  sectionSubjects,
  sectionSubjectsLive,
  sectionsLive,
  softDelete,
  standardSubjects,
  standardSubjectsLive,
  standardsLive,
  subjects,
  subjectsLive,
  withTenant,
} from '@roviq/database';
import { getRequestContext } from '@roviq/request-context';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { CatalogImportPlan } from '../catalog/catalog-import.ts';
import { SubjectRepository } from './subject.repository.ts';
import type {
  CatalogContext,
  CatalogContextResult,
  CatalogImportResult,
  CreateSubjectData,
  CreateSubjectResult,
  SectionSubjectLink,
  SubjectLinkFailure,
  SubjectLinkResult,
  SubjectNameOption,
  SubjectRecord,
  UpdateSubjectData,
} from './types.ts';

// Read-side columns are pulled from `subjects_live` (security_invoker view that
// hides soft-deleted rows). Writes target the underlying `subjects` table.
const liveColumns = {
  id: subjectsLive.id,
  tenantId: subjectsLive.tenantId,
  name: subjectsLive.name,
  shortName: subjectsLive.shortName,
  boardCode: subjectsLive.boardCode,
  type: subjectsLive.type,
  isMandatory: subjectsLive.isMandatory,
  hasPractical: subjectsLive.hasPractical,
  theoryMarks: subjectsLive.theoryMarks,
  practicalMarks: subjectsLive.practicalMarks,
  internalMarks: subjectsLive.internalMarks,
  isElective: subjectsLive.isElective,
  electiveGroup: subjectsLive.electiveGroup,
  createdAt: subjectsLive.createdAt,
  updatedAt: subjectsLive.updatedAt,
} as const;

// Same projection on the base table — used by INSERT … RETURNING and
// UPDATE … RETURNING which can't return through a view.
const writeReturning = {
  id: subjects.id,
  tenantId: subjects.tenantId,
  name: subjects.name,
  shortName: subjects.shortName,
  boardCode: subjects.boardCode,
  type: subjects.type,
  isMandatory: subjects.isMandatory,
  hasPractical: subjects.hasPractical,
  theoryMarks: subjects.theoryMarks,
  practicalMarks: subjects.practicalMarks,
  internalMarks: subjects.internalMarks,
  isElective: subjects.isElective,
  electiveGroup: subjects.electiveGroup,
  createdAt: subjects.createdAt,
  updatedAt: subjects.updatedAt,
} as const;

type SubjectTypeEnum = (typeof subjects.type.enumValues)[number];

@Injectable()
export class SubjectDrizzleRepository extends SubjectRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  private getTenantId(): string {
    const { tenantId } = getRequestContext();
    if (!tenantId) throw new Error('Tenant context is required');
    return tenantId;
  }

  async findById(id: string): Promise<SubjectRecord | null> {
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      const rows = await tx.select(liveColumns).from(subjectsLive).where(eq(subjectsLive.id, id));
      return (rows[0] as SubjectRecord | undefined) ?? null;
    });
  }

  async findAll(): Promise<SubjectRecord[]> {
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      return tx.select(liveColumns).from(subjectsLive).orderBy(asc(subjectsLive.name)) as Promise<
        SubjectRecord[]
      >;
    });
  }

  async findByStandard(standardId: string): Promise<SubjectRecord[]> {
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      const links = await tx
        .select({ subjectId: standardSubjectsLive.subjectId })
        .from(standardSubjectsLive)
        .where(eq(standardSubjectsLive.standardId, standardId));

      if (links.length === 0) return [];

      const subjectIds = links.map((l) => l.subjectId);
      return tx
        .select(liveColumns)
        .from(subjectsLive)
        .where(inArray(subjectsLive.id, subjectIds))
        .orderBy(asc(subjectsLive.name)) as Promise<SubjectRecord[]>;
    });
  }

  async findSectionLinks(standardId: string): Promise<SectionSubjectLink[]> {
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) =>
      tx
        .select({
          subjectId: sectionSubjectsLive.subjectId,
          sectionId: sectionSubjectsLive.sectionId,
        })
        .from(sectionSubjectsLive)
        .innerJoin(sectionsLive, eq(sectionsLive.id, sectionSubjectsLive.sectionId))
        .innerJoin(subjectsLive, eq(subjectsLive.id, sectionSubjectsLive.subjectId))
        .innerJoin(
          standardSubjectsLive,
          and(
            eq(standardSubjectsLive.subjectId, sectionSubjectsLive.subjectId),
            eq(standardSubjectsLive.standardId, sectionsLive.standardId),
          ),
        )
        .where(eq(sectionsLive.standardId, standardId))
        .orderBy(asc(sectionSubjectsLive.subjectId), asc(sectionSubjectsLive.sectionId)),
    );
  }

  async findByAcademicYear(academicYearId: string): Promise<SubjectNameOption[]> {
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      // One batched read for label maps: every subject linked to the year's
      // standards, each tagged with its standard for client-side grouping.
      return tx
        .select({
          id: subjectsLive.id,
          name: subjectsLive.name,
          standardId: standardSubjectsLive.standardId,
        })
        .from(standardSubjectsLive)
        .innerJoin(standardsLive, eq(standardsLive.id, standardSubjectsLive.standardId))
        .innerJoin(subjectsLive, eq(subjectsLive.id, standardSubjectsLive.subjectId))
        .where(eq(standardsLive.academicYearId, academicYearId))
        .orderBy(asc(subjectsLive.name));
    });
  }

  async create(data: CreateSubjectData): Promise<CreateSubjectResult> {
    const tenantId = this.getTenantId();
    const { userId } = getRequestContext();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      // Foreign keys accept any institute's row; the views under RLS do not.
      const standardIds = [...new Set(data.standardIds ?? [])];
      const sectionIds = [...new Set(data.sectionIds ?? [])];
      if (standardIds.length > 0) {
        const found = await tx
          .select({ id: standardsLive.id })
          .from(standardsLive)
          .where(inArray(standardsLive.id, standardIds));
        if (found.length !== standardIds.length) return { kind: 'standard_not_found' };
      }
      if (sectionIds.length > 0) {
        const found = await tx
          .select({ id: sectionsLive.id })
          .from(sectionsLive)
          .where(
            and(
              inArray(sectionsLive.id, sectionIds),
              inArray(sectionsLive.standardId, standardIds),
            ),
          );
        if (found.length !== sectionIds.length) return { kind: 'section_not_found' };
      }

      const subject = await this.insertSubject(tx, data);

      for (const standardId of standardIds) await this.linkToStandard(tx, [subject.id], standardId);

      // Link to sections if provided
      if (sectionIds.length > 0) {
        await tx.insert(sectionSubjects).values(
          sectionIds.map((sectionId) => ({
            tenantId,
            subjectId: subject.id,
            sectionId,
            createdBy: userId,
            updatedBy: userId,
          })),
        );
      }

      return { kind: 'ok', record: subject };
    });
  }

  async update(id: string, data: UpdateSubjectData): Promise<SubjectRecord> {
    const tenantId = this.getTenantId();
    const { userId } = getRequestContext();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      const rows = await tx
        .update(subjects)
        .set({
          ...(data.name !== undefined && { name: data.name }),
          ...(data.shortName !== undefined && { shortName: data.shortName }),
          ...(data.boardCode !== undefined && { boardCode: data.boardCode }),
          ...(data.type !== undefined && { type: data.type as SubjectTypeEnum }),
          ...(data.isMandatory !== undefined && { isMandatory: data.isMandatory }),
          ...(data.hasPractical !== undefined && { hasPractical: data.hasPractical }),
          ...(data.theoryMarks !== undefined && { theoryMarks: data.theoryMarks }),
          ...(data.practicalMarks !== undefined && { practicalMarks: data.practicalMarks }),
          ...(data.internalMarks !== undefined && { internalMarks: data.internalMarks }),
          ...(data.isElective !== undefined && { isElective: data.isElective }),
          ...(data.electiveGroup !== undefined && { electiveGroup: data.electiveGroup }),
          updatedBy: userId,
        })
        .where(and(eq(subjects.id, id), isNull(subjects.deletedAt)))
        .returning(writeReturning);

      if (rows.length === 0)
        throw new BusinessException(ErrorCode.SUBJECT_NOT_FOUND, `Subject ${id} not found`);
      return rows[0] as SubjectRecord;
    });
  }

  async softDelete(id: string): Promise<void> {
    const tenantId = this.getTenantId();
    await withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      await softDelete(tx, subjects, id);
    });
  }

  async assignToStandard(subjectId: string, standardId: string): Promise<SubjectLinkResult> {
    const tenantId = this.getTenantId();
    const { userId } = getRequestContext();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      const missing = await this.missingForStandardLink(tx, subjectId, standardId);
      if (missing) return missing;
      await tx
        .insert(standardSubjects)
        .values({ tenantId, subjectId, standardId, createdBy: userId, updatedBy: userId })
        .onConflictDoNothing();
      return { kind: 'ok' };
    });
  }

  async removeFromStandard(subjectId: string, standardId: string): Promise<SubjectLinkResult> {
    const tenantId = this.getTenantId();
    const { userId } = getRequestContext();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      const missing = await this.missingForStandardLink(tx, subjectId, standardId);
      if (missing) return missing;
      await tx
        .update(standardSubjects)
        .set({ deletedAt: new Date(), deletedBy: userId, updatedBy: userId })
        .where(
          and(
            eq(standardSubjects.subjectId, subjectId),
            eq(standardSubjects.standardId, standardId),
            isNull(standardSubjects.deletedAt),
          ),
        );
      const classSections = await tx
        .select({ id: sectionsLive.id })
        .from(sectionsLive)
        .where(eq(sectionsLive.standardId, standardId));
      await tx
        .update(sectionSubjects)
        .set({ deletedAt: new Date(), deletedBy: userId, updatedBy: userId })
        .where(
          and(
            eq(sectionSubjects.subjectId, subjectId),
            inArray(
              sectionSubjects.sectionId,
              classSections.map((section) => section.id),
            ),
            isNull(sectionSubjects.deletedAt),
          ),
        );
      return { kind: 'ok' };
    });
  }

  async assignToSection(subjectId: string, sectionId: string): Promise<SubjectLinkResult> {
    const tenantId = this.getTenantId();
    const { userId } = getRequestContext();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      const missing = await this.missingForSectionLink(tx, subjectId, sectionId);
      if (missing) return missing;
      if (!(await this.taughtInClassOf(tx, subjectId, sectionId))) {
        return { kind: 'section_not_found' };
      }
      await tx
        .insert(sectionSubjects)
        .values({ tenantId, subjectId, sectionId, createdBy: userId, updatedBy: userId })
        .onConflictDoNothing();
      return { kind: 'ok' };
    });
  }

  async removeFromSection(subjectId: string, sectionId: string): Promise<SubjectLinkResult> {
    const tenantId = this.getTenantId();
    const { userId } = getRequestContext();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      const missing = await this.missingForSectionLink(tx, subjectId, sectionId);
      if (missing) return missing;
      await tx
        .update(sectionSubjects)
        .set({ deletedAt: new Date(), deletedBy: userId, updatedBy: userId })
        .where(
          and(
            eq(sectionSubjects.subjectId, subjectId),
            eq(sectionSubjects.sectionId, sectionId),
            isNull(sectionSubjects.deletedAt),
          ),
        );
      return { kind: 'ok' };
    });
  }

  async findCatalogContext(standardId: string): Promise<CatalogContextResult> {
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), (tx) =>
      this.readCatalogContext(tx, standardId),
    );
  }

  async importFromCatalog(
    standardId: string,
    plan: (context: CatalogContext) => CatalogImportPlan,
  ): Promise<CatalogImportResult> {
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:subject'), async (tx) => {
      // Names are not unique: imports of one institute run one after another, so that two at once,
      // for two classes too, do not each create the same subject. Holds for imports only: a subject
      // created by hand meanwhile is not waited for.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`subject-import:${tenantId}`}, 0))`,
      );
      // A subject being deleted is waited for, and no other can be until the links are written.
      await tx
        .select({ id: subjects.id })
        .from(subjects) // allow-base-read: the rows are locked; the filter is the view's
        .where(isNull(subjects.deletedAt))
        .orderBy(asc(subjects.id))
        .for('no key update');
      const context = await this.readCatalogContext(tx, standardId);
      if (context.kind !== 'ok') return context;
      const planned = plan(context);
      if (planned.kind !== 'ok') return planned;

      const created: SubjectRecord[] = [];
      for (const entry of planned.create) {
        created.push(
          await this.insertSubject(tx, {
            name: entry.name,
            shortName: entry.shortName,
            boardCode: entry.boardCode ?? undefined,
            type: entry.type,
            isMandatory: entry.isMandatory,
            hasPractical: entry.hasPractical,
            theoryMarks: entry.theoryMax,
            practicalMarks: entry.practicalMax,
            internalMarks: entry.internalMax,
            isElective: entry.isElective,
            electiveGroup: entry.electiveGroup ?? undefined,
          }),
        );
      }
      await this.linkToStandard(
        tx,
        [...created.map((subject) => subject.id), ...planned.linkIds],
        standardId,
      );
      const linked =
        planned.linkIds.length === 0
          ? []
          : ((await tx
              .select(liveColumns)
              .from(subjectsLive)
              .where(inArray(subjectsLive.id, planned.linkIds))
              .orderBy(asc(subjectsLive.name))) as SubjectRecord[]);
      return { kind: 'ok', created, linked, alreadyInClass: planned.alreadyInClass };
    });
  }

  private async readCatalogContext(
    tx: DrizzleDB,
    standardId: string,
  ): Promise<CatalogContextResult> {
    const [standard] = await tx
      .select({ level: standardsLive.numericOrder })
      .from(standardsLive)
      .where(eq(standardsLive.id, standardId))
      .limit(1);
    if (!standard) return { kind: 'standard_not_found' };
    const affiliations = await tx
      .select({ board: instituteAffiliationsLive.board })
      .from(instituteAffiliationsLive)
      .where(ne(instituteAffiliationsLive.affiliationStatus, AffiliationStatus.REVOKED))
      .orderBy(asc(instituteAffiliationsLive.board));
    const found = await tx
      .select({
        id: subjectsLive.id,
        name: subjectsLive.name,
        boardCode: subjectsLive.boardCode,
        type: subjectsLive.type,
        isMandatory: subjectsLive.isMandatory,
        theoryMarks: subjectsLive.theoryMarks,
        practicalMarks: subjectsLive.practicalMarks,
        internalMarks: subjectsLive.internalMarks,
        linkId: standardSubjectsLive.id,
      })
      .from(subjectsLive)
      .leftJoin(
        standardSubjectsLive,
        and(
          eq(standardSubjectsLive.subjectId, subjectsLive.id),
          eq(standardSubjectsLive.standardId, standardId),
        ),
      );
    return {
      kind: 'ok',
      level: standard.level,
      boards: affiliations.map(({ board }) => board),
      subjects: found.map(({ linkId, ...subject }) => ({ ...subject, isInClass: linkId !== null })),
    };
  }

  private async insertSubject(tx: DrizzleDB, data: CreateSubjectData): Promise<SubjectRecord> {
    const { userId } = getRequestContext();
    const rows = await tx
      .insert(subjects)
      .values({
        tenantId: this.getTenantId(),
        name: data.name,
        shortName: data.shortName,
        boardCode: data.boardCode,
        type: (data.type as SubjectTypeEnum) ?? 'ACADEMIC',
        isMandatory: data.isMandatory,
        hasPractical: data.hasPractical,
        theoryMarks: data.theoryMarks,
        practicalMarks: data.practicalMarks,
        internalMarks: data.internalMarks,
        isElective: data.isElective,
        electiveGroup: data.electiveGroup,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning(writeReturning);
    return rows[0] as SubjectRecord;
  }

  /** The subjects and the standard have been read under the institute's own context. */
  private async linkToStandard(
    tx: DrizzleDB,
    subjectIds: string[],
    standardId: string,
  ): Promise<void> {
    if (subjectIds.length === 0) return;
    const { userId } = getRequestContext();
    await tx
      .insert(standardSubjects)
      .values(
        subjectIds.map((subjectId) => ({
          tenantId: this.getTenantId(),
          subjectId,
          standardId,
          createdBy: userId,
          updatedBy: userId,
        })),
      )
      .onConflictDoNothing();
  }

  // Foreign keys accept any institute's row; these reads under RLS do not.
  private async subjectExists(tx: DrizzleDB, subjectId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: subjectsLive.id })
      .from(subjectsLive)
      .where(eq(subjectsLive.id, subjectId))
      .limit(1);
    return row !== undefined;
  }

  private async missingForStandardLink(
    tx: DrizzleDB,
    subjectId: string,
    standardId: string,
  ): Promise<SubjectLinkFailure | null> {
    if (!(await this.subjectExists(tx, subjectId))) return { kind: 'subject_not_found' };
    const [standard] = await tx
      .select({ id: standardsLive.id })
      .from(standardsLive)
      .where(eq(standardsLive.id, standardId))
      .limit(1);
    return standard ? null : { kind: 'standard_not_found' };
  }

  private async missingForSectionLink(
    tx: DrizzleDB,
    subjectId: string,
    sectionId: string,
  ): Promise<SubjectLinkFailure | null> {
    if (!(await this.subjectExists(tx, subjectId))) return { kind: 'subject_not_found' };
    const [section] = await tx
      .select({ id: sectionsLive.id })
      .from(sectionsLive)
      .where(eq(sectionsLive.id, sectionId))
      .limit(1);
    return section ? null : { kind: 'section_not_found' };
  }

  /** Whether the section's standard teaches the subject. */
  private async taughtInClassOf(
    tx: DrizzleDB,
    subjectId: string,
    sectionId: string,
  ): Promise<boolean> {
    const [row] = await tx
      .select({ id: standardSubjectsLive.id })
      .from(standardSubjectsLive)
      .innerJoin(sectionsLive, eq(sectionsLive.standardId, standardSubjectsLive.standardId))
      .where(and(eq(sectionsLive.id, sectionId), eq(standardSubjectsLive.subjectId, subjectId)))
      .limit(1);
    return row !== undefined;
  }
}
