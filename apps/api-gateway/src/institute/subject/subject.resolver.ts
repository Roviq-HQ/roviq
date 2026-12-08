import { ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { Args, Context, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AuditEntity, markAuditChanges } from '@roviq/audit';
import { GqlAuthGuard, InstituteScopeGuard } from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import { CreateSubjectInput } from './dto/create-subject.input.ts';
import { ImportCatalogSubjectsInput } from './dto/import-catalog-subjects.input.ts';
import { UpdateSubjectInput } from './dto/update-subject.input.ts';
import { SectionSubjectLinkModel } from './models/section-subject-link.model.ts';
import { SubjectModel } from './models/subject.model.ts';
import { CatalogImportModel, SubjectCatalogModel } from './models/subject-catalog.model.ts';
import { SubjectOptionModel } from './models/subject-option.model.ts';
import type { SectionSubjectLink, SubjectNameOption, SubjectRecord } from './repositories/types.ts';
import { SubjectService } from './subject.service.ts';

const auditSubject = ({ id, name }: SubjectModel) => ({ id, name });

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => SubjectModel)
export class SubjectResolver {
  constructor(private readonly subjectService: SubjectService) {}

  @Query(() => [SubjectModel], { description: 'List every subject in the current institute.' })
  @CheckAbility({ action: 'read', subject: 'Subject' })
  async subjects(): Promise<SubjectRecord[]> {
    return this.subjectService.findAll();
  }

  @Query(() => SubjectModel, { description: 'Fetch a subject by id.' })
  @CheckAbility({ action: 'read', subject: 'Subject' })
  async subject(@Args('id', { type: () => ID }) id: string): Promise<SubjectRecord> {
    return this.subjectService.findById(id);
  }

  @Query(() => [SubjectModel], {
    description: 'Subjects linked to the given standard via `standard_subjects`.',
  })
  @CheckAbility({ action: 'read', subject: 'Subject' })
  async subjectsByStandard(
    @Args('standardId', { type: () => ID }) standardId: string,
  ): Promise<SubjectRecord[]> {
    return this.subjectService.findByStandard(standardId);
  }

  @Query(() => [SubjectOptionModel], {
    description:
      'Every subject linked to the year’s standards, each tagged with its standard. One batched read replacing per-standard fan-out for label maps.',
  })
  @CheckAbility({ action: 'read', subject: 'Subject' })
  async subjectsByAcademicYear(
    @Args('academicYearId', {
      type: () => ID,
      nullable: true,
      description: 'Defaults to the active academic year when omitted.',
    })
    academicYearId?: string | null,
  ): Promise<SubjectNameOption[]> {
    return this.subjectService.findByAcademicYear(academicYearId);
  }

  @Query(() => [SectionSubjectLinkModel], {
    description: 'Which of the standard’s sections each subject is taught in.',
  })
  @CheckAbility({ action: 'read', subject: 'Subject' })
  async sectionSubjectLinks(
    @Args('standardId', { type: () => ID }) standardId: string,
  ): Promise<SectionSubjectLink[]> {
    return this.subjectService.findSectionLinks(standardId);
  }

  @Mutation(() => SubjectModel, { description: 'Create a subject in the current institute.' })
  @CheckAbility({ action: 'create', subject: 'Subject' })
  async createSubject(@Args('input') input: CreateSubjectInput): Promise<SubjectRecord> {
    return this.subjectService.create(input);
  }

  @Query(() => SubjectCatalogModel, {
    description:
      'What the catalogs of the institute’s own boards hold for a class, with what the institute and the class have already.',
  })
  @CheckAbility({ action: 'create', subject: 'Subject' })
  async subjectCatalog(
    @Args('standardId', { type: () => ID }, ParseUUIDPipe) standardId: string,
  ): Promise<SubjectCatalogModel> {
    return this.subjectService.findCatalog(standardId);
  }

  @Mutation(() => CatalogImportModel, {
    description:
      'Give a class subjects of the board catalog: all of them or none. A subject the institute has already, by name or board code, is linked to the class instead of created again.',
  })
  @CheckAbility({ action: 'create', subject: 'Subject' })
  @AuditEntity({ entityType: 'Standard', idFrom: 'input.standardId', actionType: 'UPDATE' })
  async importCatalogSubjects(
    @Args('input') input: ImportCatalogSubjectsInput,
    @Context() ctx: { req: object },
  ): Promise<CatalogImportModel> {
    const result = await this.subjectService.importFromCatalog(input);
    const { created, linked } = result;
    markAuditChanges(ctx.req, {
      ...(created.length > 0 && {
        subjectsCreated: { old: null, new: created.map(auditSubject) },
      }),
      ...(linked.length > 0 && { subjectsLinked: { old: null, new: linked.map(auditSubject) } }),
    });
    return result;
  }

  @Mutation(() => SubjectModel, { description: 'Update an existing subject by id.' })
  @CheckAbility({ action: 'update', subject: 'Subject' })
  async updateSubject(
    @Args('id', { type: () => ID }) id: string,
    @Args('input') input: UpdateSubjectInput,
  ): Promise<SubjectRecord> {
    return this.subjectService.update(id, input);
  }

  @Mutation(() => Boolean, {
    description: 'Soft-delete a subject. Returns true on success.',
  })
  @CheckAbility({ action: 'delete', subject: 'Subject' })
  async deleteSubject(@Args('id', { type: () => ID }) id: string): Promise<boolean> {
    return this.subjectService.delete(id);
  }

  // SS-004: assign / remove mutations now return the affected SubjectModel
  // for cache-update parity with `assignClassTeacher` (SectionModel). Clients
  // get the updated link state in the same response without a follow-up
  // fetch — matches the pattern other domain mutations use.
  @Mutation(() => SubjectModel, {
    description:
      'Link the subject to a standard (idempotent). Returns the subject for cache-update parity.',
  })
  @CheckAbility({ action: 'update', subject: 'Subject' })
  async assignSubjectToStandard(
    @Args('subjectId', { type: () => ID }) subjectId: string,
    @Args('standardId', { type: () => ID }) standardId: string,
  ): Promise<SubjectRecord> {
    await this.subjectService.assignToStandard(subjectId, standardId);
    return this.subjectService.findById(subjectId);
  }

  @Mutation(() => SubjectModel, {
    description:
      'Remove the subject from a standard and from its sections (idempotent). Returns the subject.',
  })
  @CheckAbility({ action: 'update', subject: 'Subject' })
  async removeSubjectFromStandard(
    @Args('subjectId', { type: () => ID }) subjectId: string,
    @Args('standardId', { type: () => ID }) standardId: string,
  ): Promise<SubjectRecord> {
    await this.subjectService.removeFromStandard(subjectId, standardId);
    return this.subjectService.findById(subjectId);
  }

  @Mutation(() => SubjectModel, {
    description:
      'Link the subject to a section (idempotent). The section’s standard must teach the subject. Returns the subject for cache-update parity.',
  })
  @CheckAbility({ action: 'update', subject: 'Subject' })
  async assignSubjectToSection(
    @Args('subjectId', { type: () => ID }) subjectId: string,
    @Args('sectionId', { type: () => ID }) sectionId: string,
  ): Promise<SubjectRecord> {
    await this.subjectService.assignToSection(subjectId, sectionId);
    return this.subjectService.findById(subjectId);
  }

  @Mutation(() => SubjectModel, {
    description: 'Remove the subject from a section (idempotent). Returns the subject.',
  })
  @CheckAbility({ action: 'update', subject: 'Subject' })
  async removeSubjectFromSection(
    @Args('subjectId', { type: () => ID }) subjectId: string,
    @Args('sectionId', { type: () => ID }) sectionId: string,
  ): Promise<SubjectRecord> {
    await this.subjectService.removeFromSection(subjectId, sectionId);
    return this.subjectService.findById(subjectId);
  }
}
