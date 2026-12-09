import { UseGuards } from '@nestjs/common';
import { Args, ID, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  assertTenantContext,
  CurrentUser,
  GqlAuthGuard,
  InstituteScopeGuard,
} from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility, CurrentAbility } from '@roviq/casl';
import type { AppAbility, AuthUser } from '@roviq/common-types';
import { FeatureGuard, RequiresFeature } from '@roviq/entitlements';
import {
  CreateCoScholasticAreaInput,
  CreateReportCardInput,
  CreateSubjectTopicInput,
  EnterCoScholasticInput,
  EnterTopicAssessmentsInput,
  UpdateReportCardInput,
} from './dto/examination.inputs.ts';
import { ExaminationConfigService } from './examination-config.service.ts';
import { ExaminationMarksService } from './examination-marks.service.ts';
import {
  CoScholasticAreaModel,
  ReportCardInstanceModel,
  ReportCardModel,
  SubjectTopicModel,
} from './models/examination.model.ts';
import { ReportCardService } from './report-card.service.ts';
import { ReportCardPdfService } from './report-card-pdf.service.ts';
import type { ReportCardInstanceRecord } from './repositories/types.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, FeatureGuard, AbilityGuard)
@Resolver()
export class ReportCardResolver {
  constructor(
    private readonly config: ExaminationConfigService,
    private readonly marks: ExaminationMarksService,
    private readonly cards: ReportCardService,
    private readonly pdf: ReportCardPdfService,
  ) {}

  // ── NEP subject topics ──────────────────────────────────────────────────────

  @Query(() => [SubjectTopicModel], { description: 'NEP topics for a subject.' })
  @CheckAbility({ action: 'read', subject: 'Exam' })
  subjectTopics(
    @Args('subjectId', { type: () => ID }) subjectId: string,
    @Args('standardId', { type: () => ID, nullable: true }) standardId: string | null,
  ): Promise<SubjectTopicModel[]> {
    return this.config.listSubjectTopics(subjectId, standardId ?? undefined) as Promise<
      SubjectTopicModel[]
    >;
  }

  @Mutation(() => SubjectTopicModel)
  @CheckAbility({ action: 'manage', subject: 'Exam' })
  createSubjectTopic(@Args('input') input: CreateSubjectTopicInput): Promise<SubjectTopicModel> {
    return this.config.createSubjectTopic(input) as Promise<SubjectTopicModel>;
  }

  @Mutation(() => Boolean)
  @CheckAbility({ action: 'manage', subject: 'Exam' })
  async deleteSubjectTopic(@Args('id', { type: () => ID }) id: string): Promise<boolean> {
    await this.config.deleteSubjectTopic(id);
    return true;
  }

  @Mutation(() => Int, {
    description:
      'Bulk-enter NEP topic competency assessments. A subject teacher enters them only for the subjects of their active timetable, in those sections.',
  })
  @CheckAbility({ action: 'enter_marks', subject: 'Exam', rows: 'scoped' })
  async enterTopicAssessments(
    @Args('input') input: EnterTopicAssessmentsInput,
    @CurrentAbility() ability: AppAbility,
  ): Promise<number> {
    const saved = await this.marks.upsertTopicAssessments(input.assessments, ability);
    return saved.length;
  }

  // ── Co-scholastic ────────────────────────────────────────────────────────────

  @Query(() => [CoScholasticAreaModel])
  @CheckAbility({ action: 'read', subject: 'Exam' })
  coScholasticAreas(): Promise<CoScholasticAreaModel[]> {
    return this.config.listCoScholasticAreas() as Promise<CoScholasticAreaModel[]>;
  }

  @Mutation(() => CoScholasticAreaModel)
  @CheckAbility({ action: 'manage', subject: 'Exam' })
  createCoScholasticArea(
    @Args('input') input: CreateCoScholasticAreaInput,
  ): Promise<CoScholasticAreaModel> {
    return this.config.createCoScholasticArea(input) as Promise<CoScholasticAreaModel>;
  }

  @Mutation(() => Boolean)
  @CheckAbility({ action: 'manage', subject: 'Exam' })
  async deleteCoScholasticArea(@Args('id', { type: () => ID }) id: string): Promise<boolean> {
    await this.config.deleteCoScholasticArea(id);
    return true;
  }

  @Mutation(() => Int, {
    description:
      'Bulk-enter co-scholastic grades. A grade has no subject, so a subject teacher enters none.',
  })
  @CheckAbility({ action: 'enter_marks', subject: 'Exam', rows: 'scoped' })
  async enterCoScholasticAssessments(
    @Args('input') input: EnterCoScholasticInput,
    @CurrentAbility() ability: AppAbility,
  ): Promise<number> {
    const saved = await this.marks.upsertCoScholasticAssessments(input.assessments, ability);
    return saved.length;
  }

  // ── Report cards ─────────────────────────────────────────────────────────────

  @Query(() => [ReportCardModel])
  @RequiresFeature('examination.report_cards')
  @CheckAbility({ action: 'read', subject: 'ReportCard', rows: 'scoped' })
  reportCards(
    @Args('academicYearId', { type: () => ID }) academicYearId: string,
    @CurrentAbility() ability: AppAbility,
  ): Promise<ReportCardModel[]> {
    return this.cards.listReportCards(academicYearId, ability) as Promise<ReportCardModel[]>;
  }

  @Query(() => ReportCardModel)
  @RequiresFeature('examination.report_cards')
  @CheckAbility({ action: 'read', subject: 'ReportCard', rows: 'scoped' })
  reportCard(
    @Args('id', { type: () => ID }) id: string,
    @CurrentAbility() ability: AppAbility,
  ): Promise<ReportCardModel> {
    return this.cards.getReadableReportCard(id, ability) as Promise<ReportCardModel>;
  }

  @Mutation(() => ReportCardModel)
  @RequiresFeature('examination.report_cards')
  @CheckAbility({ action: 'manage', subject: 'ReportCard' })
  createReportCard(@Args('input') input: CreateReportCardInput): Promise<ReportCardModel> {
    return this.cards.createReportCard(input) as Promise<ReportCardModel>;
  }

  @Mutation(() => ReportCardModel)
  @RequiresFeature('examination.report_cards')
  @CheckAbility({ action: 'manage', subject: 'ReportCard' })
  updateReportCard(
    @Args('id', { type: () => ID }) id: string,
    @Args('input') input: UpdateReportCardInput,
  ): Promise<ReportCardModel> {
    return this.cards.updateReportCard(id, input) as Promise<ReportCardModel>;
  }

  @Mutation(() => Boolean)
  @RequiresFeature('examination.report_cards')
  @CheckAbility({ action: 'manage', subject: 'ReportCard' })
  async deleteReportCard(@Args('id', { type: () => ID }) id: string): Promise<boolean> {
    await this.cards.deleteReportCard(id);
    return true;
  }

  @Mutation(() => Int, { description: 'Generate per-student instances for a section.' })
  @RequiresFeature('examination.report_cards')
  @CheckAbility({ action: 'manage', subject: 'ReportCard' })
  async generateReportCards(
    @Args('reportCardId', { type: () => ID }) reportCardId: string,
    @Args('sectionId', { type: () => ID }) sectionId: string,
  ): Promise<number> {
    const instances = await this.cards.generate(reportCardId, sectionId);
    return instances.length;
  }

  @Mutation(() => Int, { description: 'Publish all generated instances; returns the count.' })
  @RequiresFeature('examination.report_cards')
  @CheckAbility({ action: 'manage', subject: 'ReportCard' })
  publishReportCards(
    @Args('reportCardId', { type: () => ID }) reportCardId: string,
  ): Promise<number> {
    return this.cards.publish(reportCardId);
  }

  // The GraphQL type is ReportCardInstanceModel (decorator); the record's jsonb
  // `payload` already matches ReportCardPayloadModel field-for-field, so it is
  // returned as the record type (a record→model cast can't bridge the jsonb).
  @Query(() => [ReportCardInstanceModel], { description: 'Instances of a report card.' })
  @RequiresFeature('examination.report_cards')
  @CheckAbility({ action: 'read', subject: 'ReportCard', rows: 'scoped' })
  reportCardInstances(
    @Args('reportCardId', { type: () => ID }) reportCardId: string,
    @CurrentAbility() ability: AppAbility,
  ): Promise<ReportCardInstanceRecord[]> {
    return this.cards.listInstances(reportCardId, ability);
  }

  @Query(() => ReportCardInstanceModel)
  @RequiresFeature('examination.report_cards')
  @CheckAbility({ action: 'read', subject: 'ReportCard', rows: 'scoped' })
  reportCardInstance(
    @Args('reportCardId', { type: () => ID }) reportCardId: string,
    @Args('studentProfileId', { type: () => ID }) studentProfileId: string,
    @CurrentAbility() ability: AppAbility,
  ): Promise<ReportCardInstanceRecord> {
    return this.cards.getInstance(reportCardId, studentProfileId, ability);
  }

  @Query(() => [ReportCardInstanceModel], {
    description:
      'Published report cards of the signed-in student, or of the children a signed-in guardian is linked to. Empty for staff.',
  })
  @RequiresFeature('examination.report_cards')
  @CheckAbility({ action: 'read', subject: 'ReportCard', rows: 'scoped' })
  myReportCards(
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ): Promise<ReportCardInstanceRecord[]> {
    assertTenantContext(user);
    return this.cards.listOwn(user.membershipId, ability);
  }

  @Query(() => String, { description: 'Base64-encoded report-card PDF.' })
  @RequiresFeature('examination.report_cards')
  @CheckAbility({ action: 'read', subject: 'ReportCard', rows: 'scoped' })
  async reportCardPdf(
    @Args('instanceId', { type: () => ID }) instanceId: string,
    @CurrentAbility() ability: AppAbility,
  ): Promise<string> {
    const buffer = await this.pdf.render(instanceId, ability);
    return buffer.toString('base64');
  }
}
