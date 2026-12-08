import { Injectable } from '@nestjs/common';
import { type AppAbility, BusinessException, ErrorCode } from '@roviq/common-types';
import { assertExamRefs } from './examination-refs.ts';
import { ReportCardGenerationService } from './report-card-generation.service.ts';
import { ExaminationRepository } from './repositories/examination.repository.ts';
import type {
  CreateReportCardData,
  ReportCardInstanceRecord,
  ReportCardRecord,
} from './repositories/types.ts';

/** Report-card config CRUD + generate/publish orchestration + instance reads. */
@Injectable()
export class ReportCardService {
  constructor(
    private readonly repo: ExaminationRepository,
    private readonly generation: ReportCardGenerationService,
  ) {}

  async createReportCard(data: CreateReportCardData): Promise<ReportCardRecord> {
    await assertExamRefs(this.repo, {
      academicYearId: data.academicYearId,
      examTermIds: [data.examTermId],
      gradingSchemeIds: [data.gradingSchemeId],
    });
    return this.repo.createReportCard(data);
  }

  async updateReportCard(
    id: string,
    data: Partial<CreateReportCardData>,
  ): Promise<ReportCardRecord> {
    // The card first, so a missing card is the answer whatever else was sent.
    await this.getReportCard(id);
    await assertExamRefs(this.repo, {
      academicYearId: data.academicYearId,
      examTermIds: [data.examTermId],
      gradingSchemeIds: [data.gradingSchemeId],
    });
    return this.repo.updateReportCard(id, data);
  }

  listReportCards(academicYearId: string, ability: AppAbility): Promise<ReportCardRecord[]> {
    return this.repo.listReportCards(academicYearId, ability);
  }

  async getReadableReportCard(id: string, ability: AppAbility): Promise<ReportCardRecord> {
    const card = await this.repo.findReadableReportCardById(id, ability);
    if (!card) throw new BusinessException(ErrorCode.REPORT_CARD_NOT_FOUND, `Report card ${id}`);
    return card;
  }

  async getReportCard(id: string): Promise<ReportCardRecord> {
    const card = await this.repo.findReportCardById(id);
    if (!card) throw new BusinessException(ErrorCode.REPORT_CARD_NOT_FOUND, `Report card ${id}`);
    return card;
  }

  deleteReportCard(id: string): Promise<void> {
    return this.repo.softDeleteReportCard(id);
  }

  /** Compute (or recompute) per-student instances for a section. */
  generate(reportCardId: string, sectionId: string): Promise<ReportCardInstanceRecord[]> {
    return this.generation.generate(reportCardId, sectionId);
  }

  /** Release all generated instances to students/parents. Returns the count. */
  publish(reportCardId: string): Promise<number> {
    return this.generation.publish(reportCardId);
  }

  /** Instances the ability covers: all for staff who manage report cards, own ones otherwise. */
  listInstances(reportCardId: string, ability: AppAbility): Promise<ReportCardInstanceRecord[]> {
    return this.repo.listReportCardInstances(reportCardId, ability);
  }

  async getInstance(
    reportCardId: string,
    studentProfileId: string,
    ability: AppAbility,
  ): Promise<ReportCardInstanceRecord> {
    const inst = await this.repo.findReportCardInstance(reportCardId, studentProfileId, ability);
    if (!inst) throw new BusinessException(ErrorCode.REPORT_CARD_NOT_FOUND, 'Instance not found');
    return inst;
  }

  /** The published report cards of the signed-in student, or of the guardian's children. */
  listOwn(membershipId: string, ability: AppAbility): Promise<ReportCardInstanceRecord[]> {
    return this.repo.listOwnReportCardInstances(membershipId, ability);
  }
}
