import { Injectable } from '@nestjs/common';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { i18nDisplay } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { AcademicYearRepository } from '../academic-year/repositories/academic-year.repository.ts';
import { StandardRepository } from '../standard/repositories/standard.repository.ts';
import type { CreateSectionInput } from './dto/create-section.input.ts';
import type { UpdateSectionInput } from './dto/update-section.input.ts';
import { SectionRepository } from './repositories/section.repository.ts';
import type {
  ClassTeacherOption,
  SectionRecord,
  SectionWriteResult,
} from './repositories/types.ts';

@Injectable()
export class SectionService {
  constructor(
    private readonly repo: SectionRepository,
    private readonly standardRepo: StandardRepository,
    private readonly eventBus: EventBusService,
    private readonly academicYearRepo: AcademicYearRepository,
  ) {}

  async findById(id: string): Promise<SectionRecord> {
    const record = await this.repo.findById(id);
    if (!record)
      throw new BusinessException(ErrorCode.SECTION_NOT_FOUND, `Section ${id} not found`);
    return record;
  }

  async findByStandard(standardId: string): Promise<SectionRecord[]> {
    return this.repo.findByStandard(standardId);
  }

  async findByAcademicYear(academicYearId?: string | null): Promise<SectionRecord[]> {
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

  async create(input: CreateSectionInput): Promise<SectionRecord> {
    // SS-003: when the parent standard has streamApplicable=true (typically
    // higher-secondary classes — Science / Commerce / Arts), every section
    // under it MUST declare a stream. Validating in service rather than DB so
    // the error code reaches GraphQL extensions cleanly.
    const parent = await this.standardRepo.findById(input.standardId);
    if (!parent) {
      throw new BusinessException(
        ErrorCode.STANDARD_NOT_FOUND,
        `Standard ${input.standardId} not found`,
      );
    }
    if (parent.streamApplicable && !input.stream) {
      throw new BusinessException(
        ErrorCode.STREAM_REQUIRED,
        `Sections under "${i18nDisplay(parent.name)}" must declare a stream (Science / Commerce / Arts).`,
      );
    }

    const record = this.unwrap(await this.repo.create(input), input.standardId);

    this.eventBus.emit(EVENT_PATTERNS.SECTION.created, {
      sectionId: record.id,
      tenantId: record.tenantId,
      standardId: record.standardId,
    });

    return record;
  }

  async update(id: string, input: UpdateSectionInput): Promise<SectionRecord> {
    const record = this.unwrap(await this.repo.update(id, input), id);

    this.eventBus.emit(EVENT_PATTERNS.SECTION.updated, {
      sectionId: record.id,
      tenantId: record.tenantId,
    });

    return record;
  }

  async findClassTeacherOptions(): Promise<ClassTeacherOption[]> {
    return this.repo.findClassTeacherOptions();
  }

  async assignClassTeacher(sectionId: string, classTeacherId: string): Promise<SectionRecord> {
    const record = this.unwrap(await this.repo.update(sectionId, { classTeacherId }), sectionId);
    this.eventBus.emit(EVENT_PATTERNS.SECTION.teacher_assigned, {
      sectionId: record.id,
      tenantId: record.tenantId,
      classTeacherId,
    });
    return record;
  }

  private unwrap(result: SectionWriteResult, id: string): SectionRecord {
    switch (result.kind) {
      case 'ok':
        return result.record;
      case 'year_not_found':
        throw new BusinessException(
          ErrorCode.ACADEMIC_YEAR_NOT_FOUND,
          'Academic year not found in this institute',
        );
      case 'standard_not_found':
        throw new BusinessException(
          ErrorCode.STANDARD_NOT_FOUND,
          `Standard ${id} not found in this academic year`,
        );
      case 'section_not_found':
        throw new BusinessException(ErrorCode.SECTION_NOT_FOUND, `Section ${id} not found`);
      case 'class_teacher_not_found':
        throw new BusinessException(
          ErrorCode.MEMBERSHIP_NOT_FOUND,
          'Class teacher is not a current staff member of this institute',
        );
    }
  }

  async delete(id: string): Promise<boolean> {
    const existing = await this.findById(id);
    await this.repo.softDelete(id);
    // HL-009-style envelope parity: include tenantId on delete events.
    this.eventBus.emit(EVENT_PATTERNS.SECTION.deleted, {
      sectionId: id,
      tenantId: existing.tenantId,
    });
    return true;
  }
}
