import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import { GqlAuthGuard, InstituteScopeGuard } from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import { CreateSectionInput } from './dto/create-section.input.ts';
import { UpdateSectionInput } from './dto/update-section.input.ts';
import { ClassTeacherModel } from './models/class-teacher.model.ts';
import { SectionModel } from './models/section.model.ts';
import type { ClassTeacherOption, SectionRecord } from './repositories/types.ts';
import { SectionService } from './section.service.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => SectionModel)
export class SectionResolver {
  constructor(private readonly sectionService: SectionService) {}

  @Query(() => [SectionModel], {
    description: 'List sections under a standard, ordered by `displayOrder`.',
  })
  @CheckAbility({ action: 'read', subject: 'Section' })
  async sections(
    @Args('standardId', { type: () => ID }) standardId: string,
  ): Promise<SectionRecord[]> {
    return this.sectionService.findByStandard(standardId);
  }

  @Query(() => [SectionModel], {
    description: 'All sections in an academic year, for grids/datesheets.',
  })
  @CheckAbility({ action: 'read', subject: 'Section' })
  async sectionsByAcademicYear(
    @Args('academicYearId', {
      type: () => ID,
      nullable: true,
      description: 'Defaults to the active academic year when omitted.',
    })
    academicYearId?: string | null,
  ): Promise<SectionRecord[]> {
    return this.sectionService.findByAcademicYear(academicYearId);
  }

  @Query(() => SectionModel, { description: 'Fetch a section by id.' })
  @CheckAbility({ action: 'read', subject: 'Section' })
  async section(@Args('id', { type: () => ID }) id: string): Promise<SectionRecord> {
    return this.sectionService.findById(id);
  }

  @Query(() => [ClassTeacherModel], {
    description:
      'Current staff members who may be a class teacher. A suspended or ended membership is left out.',
  })
  @CheckAbility({ action: 'update', subject: 'Section' })
  async classTeacherOptions(): Promise<ClassTeacherOption[]> {
    return this.sectionService.findClassTeacherOptions();
  }

  @Mutation(() => SectionModel, {
    description:
      'Create a section. When the parent standard has `streamApplicable=true`, `stream` is required (SS-003).',
  })
  @CheckAbility({ action: 'create', subject: 'Section' })
  async createSection(@Args('input') input: CreateSectionInput): Promise<SectionRecord> {
    return this.sectionService.create(input);
  }

  @Mutation(() => SectionModel, { description: 'Update an existing section by id.' })
  @CheckAbility({ action: 'update', subject: 'Section' })
  async updateSection(
    @Args('id', { type: () => ID }) id: string,
    @Args('input') input: UpdateSectionInput,
  ): Promise<SectionRecord> {
    return this.sectionService.update(id, input);
  }

  @Mutation(() => SectionModel, {
    description:
      'Set the class teacher for a section: the membership of a current staff member. To remove one, call `updateSection` with `classTeacherId: null`.',
  })
  @CheckAbility({ action: 'update', subject: 'Section' })
  async assignClassTeacher(
    @Args('sectionId', { type: () => ID }) sectionId: string,
    @Args('classTeacherId', { type: () => ID }) classTeacherId: string,
  ): Promise<SectionRecord> {
    return this.sectionService.assignClassTeacher(sectionId, classTeacherId);
  }

  @Mutation(() => Boolean, {
    description: 'Soft-delete a section. Returns true on success.',
  })
  @CheckAbility({ action: 'delete', subject: 'Section' })
  async deleteSection(@Args('id', { type: () => ID }) id: string): Promise<boolean> {
    return this.sectionService.delete(id);
  }
}
