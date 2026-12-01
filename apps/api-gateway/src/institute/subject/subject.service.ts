import { Injectable } from '@nestjs/common';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { getRequestContext } from '@roviq/request-context';
import { AcademicYearRepository } from '../academic-year/repositories/academic-year.repository';
import { catalogBoards, catalogSubjects } from './catalog/board-catalog';
import { catalogStatus, existingSubject, planCatalogImport } from './catalog/catalog-import';
import type { CreateSubjectInput } from './dto/create-subject.input';
import type { ImportCatalogSubjectsInput } from './dto/import-catalog-subjects.input';
import type { UpdateSubjectInput } from './dto/update-subject.input';
import type { CatalogImportModel, SubjectCatalogModel } from './models/subject-catalog.model';
import { SubjectRepository } from './repositories/subject.repository';
import type {
  SectionSubjectLink,
  SubjectLinkFailure,
  SubjectNameOption,
  SubjectRecord,
} from './repositories/types';

@Injectable()
export class SubjectService {
  constructor(
    private readonly repo: SubjectRepository,
    private readonly eventBus: EventBusService,
    private readonly academicYearRepo: AcademicYearRepository,
  ) {}

  private get tenantId(): string {
    const { tenantId } = getRequestContext();
    if (!tenantId) throw new Error('Tenant context required');
    return tenantId;
  }

  async findById(id: string): Promise<SubjectRecord> {
    const record = await this.repo.findById(id);
    if (!record)
      throw new BusinessException(ErrorCode.SUBJECT_NOT_FOUND, `Subject ${id} not found`);
    return record;
  }

  async findAll(): Promise<SubjectRecord[]> {
    return this.repo.findAll();
  }

  async findByStandard(standardId: string): Promise<SubjectRecord[]> {
    return this.repo.findByStandard(standardId);
  }

  async findSectionLinks(standardId: string): Promise<SectionSubjectLink[]> {
    return this.repo.findSectionLinks(standardId);
  }

  async findByAcademicYear(academicYearId?: string | null): Promise<SubjectNameOption[]> {
    return this.repo.findByAcademicYear(await this.resolveAcademicYearId(academicYearId));
  }

  // An omitted year means the current session: the single ACTIVE year.
  // Explicit years stay for planning flows working on non-active years.
  private async resolveAcademicYearId(academicYearId?: string | null): Promise<string> {
    if (academicYearId) return academicYearId;
    const active = await this.academicYearRepo.findActive();
    if (!active) {
      throw new BusinessException(
        ErrorCode.NO_ACTIVE_ACADEMIC_YEAR,
        'No academic year is currently active for this institute',
      );
    }
    return active.id;
  }

  async create(input: CreateSubjectInput): Promise<SubjectRecord> {
    const result = await this.repo.create(input);
    if (result.kind !== 'ok') throw linkError(result);
    const { record } = result;
    this.eventBus.emit(EVENT_PATTERNS.SUBJECT.created, {
      subjectId: record.id,
      tenantId: record.tenantId,
      name: record.name,
    });
    return record;
  }

  async findCatalog(standardId: string): Promise<SubjectCatalogModel> {
    const context = await this.repo.findCatalogContext(standardId);
    if (context.kind !== 'ok') throw linkError(context);
    const withCatalog = catalogBoards();
    const boards = context.boards.filter((board) => withCatalog.includes(board));
    return {
      boards: context.boards,
      catalogBoards: boards,
      subjects: catalogSubjects(boards, context.level).map((entry) => {
        const existing = existingSubject(entry, context.subjects);
        const { theoryMax, practicalMax, internalMax, ...subject } = entry;
        return {
          ...subject,
          theoryMarks: theoryMax,
          practicalMarks: practicalMax,
          internalMarks: internalMax,
          status: catalogStatus(existing),
          existingName: existing?.name ?? null,
        };
      }),
    };
  }

  /** Every chosen subject or none of them; what the institute already has is linked, not copied. */
  async importFromCatalog(input: ImportCatalogSubjectsInput): Promise<CatalogImportModel> {
    const { standardId, keys } = input;
    const result = await this.repo.importFromCatalog(standardId, ({ boards, level, subjects }) =>
      planCatalogImport(keys, catalogSubjects(boards, level), subjects),
    );
    if (result.kind === 'unknown_key') {
      throw new BusinessException(
        ErrorCode.CATALOG_SUBJECT_NOT_FOUND,
        'A chosen subject is not in the catalog of this class',
      );
    }
    if (result.kind !== 'ok') throw linkError(result);
    const { created, linked, alreadyInClass } = result;
    for (const { id: subjectId, tenantId, name } of created) {
      this.eventBus.emit(EVENT_PATTERNS.SUBJECT.created, { subjectId, tenantId, name });
    }
    for (const { id: subjectId, tenantId } of linked) {
      this.eventBus.emit(EVENT_PATTERNS.SUBJECT.assigned_to_standard, {
        subjectId,
        standardId,
        tenantId,
      });
    }
    return { created, linked, alreadyInClass };
  }

  async update(id: string, input: UpdateSubjectInput): Promise<SubjectRecord> {
    const record = await this.repo.update(id, input);
    // SS-001: emit on update so cache/search consumers see metadata changes
    // (the create / delete / assign mutations were already emitting).
    this.eventBus.emit(EVENT_PATTERNS.SUBJECT.updated, {
      subjectId: record.id,
      tenantId: record.tenantId,
      name: record.name,
    });
    return record;
  }

  async delete(id: string): Promise<boolean> {
    await this.repo.softDelete(id);
    // HL-009: include tenantId on delete events for consistent multi-tenant
    // routing — consumers shouldn't have to look up the row to find it.
    this.eventBus.emit(EVENT_PATTERNS.SUBJECT.deleted, { subjectId: id, tenantId: this.tenantId });
    return true;
  }

  async assignToStandard(subjectId: string, standardId: string): Promise<boolean> {
    const result = await this.repo.assignToStandard(subjectId, standardId);
    if (result.kind !== 'ok') throw linkError(result);
    this.eventBus.emit(EVENT_PATTERNS.SUBJECT.assigned_to_standard, {
      subjectId,
      standardId,
      tenantId: this.tenantId,
    });
    return true;
  }

  async removeFromStandard(subjectId: string, standardId: string): Promise<boolean> {
    const result = await this.repo.removeFromStandard(subjectId, standardId);
    if (result.kind !== 'ok') throw linkError(result);
    this.eventBus.emit(EVENT_PATTERNS.SUBJECT.removed_from_standard, {
      subjectId,
      standardId,
      tenantId: this.tenantId,
    });
    return true;
  }

  async assignToSection(subjectId: string, sectionId: string): Promise<boolean> {
    const result = await this.repo.assignToSection(subjectId, sectionId);
    if (result.kind !== 'ok') throw linkError(result);
    this.eventBus.emit(EVENT_PATTERNS.SUBJECT.assigned_to_section, {
      subjectId,
      sectionId,
      tenantId: this.tenantId,
    });
    return true;
  }

  async removeFromSection(subjectId: string, sectionId: string): Promise<boolean> {
    const result = await this.repo.removeFromSection(subjectId, sectionId);
    if (result.kind !== 'ok') throw linkError(result);
    this.eventBus.emit(EVENT_PATTERNS.SUBJECT.removed_from_section, {
      subjectId,
      sectionId,
      tenantId: this.tenantId,
    });
    return true;
  }
}

function linkError(failure: SubjectLinkFailure): BusinessException {
  switch (failure.kind) {
    case 'subject_not_found':
      return new BusinessException(ErrorCode.SUBJECT_NOT_FOUND, 'Subject not found');
    case 'standard_not_found':
      return new BusinessException(ErrorCode.STANDARD_NOT_FOUND, 'Standard not found');
    case 'section_not_found':
      return new BusinessException(ErrorCode.SECTION_NOT_FOUND, 'Section not found');
  }
}
