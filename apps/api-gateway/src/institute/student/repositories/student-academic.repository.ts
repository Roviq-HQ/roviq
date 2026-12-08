import type {
  ChangeClassData,
  ChangeClassResult,
  ChangeSectionData,
  ChangeSectionResult,
  ClassChangeRules,
  EnrolTargetData,
  EnrolTargetResult,
  PlacementResult,
  PromotionDecisionData,
  PromotionDecisionResult,
  RemoveFromYearResult,
  RenumberSectionData,
  RenumberSectionResult,
  RollNumberRules,
  StudentAcademicHistoryRecord,
  UpdateRollNumberData,
  UpdateRollNumberResult,
} from './types.ts';

export abstract class StudentAcademicRepository {
  /** Newest year first. */
  abstract listHistory(
    tenantId: string,
    studentProfileId: string,
  ): Promise<StudentAcademicHistoryRecord[]>;
  /**
   * Foreign keys do not apply RLS: the student, year, class and section are read here, in that
   * order, so another institute's id is refused as not found.
   */
  abstract checkEnrolTarget(tenantId: string, data: EnrolTargetData): Promise<EnrolTargetResult>;
  /**
   * The section is locked for the capacity rule and the insert, so the strength change is this
   * placement's own.
   */
  abstract createPlacement(
    tenantId: string,
    data: EnrolTargetData & { actorId: string },
    rules: Pick<ClassChangeRules, 'capacityOverride'>,
  ): Promise<PlacementResult>;
  /** Moves the year record to another section of its own class, in one transaction. */
  abstract changeSection(
    tenantId: string,
    data: ChangeSectionData,
    rules: Pick<ClassChangeRules, 'capacityOverride'>,
  ): Promise<ChangeSectionResult>;
  /** Moves the year record and rewrites last year's result in one transaction. */
  abstract changeClass(
    tenantId: string,
    data: ChangeClassData,
    rules: ClassChangeRules,
  ): Promise<ChangeClassResult>;
  /** Soft-deletes the year record unless the year holds any of the student's records. */
  abstract removeFromYear(
    tenantId: string,
    studentAcademicId: string,
    actorId: string,
  ): Promise<RemoveFromYearResult>;
  /** Sets the result on every id in one transaction, or on none of them. */
  abstract setPromotionDecisions(
    tenantId: string,
    data: PromotionDecisionData,
  ): Promise<PromotionDecisionResult>;
  /**
   * Gives the section's live year records of the year the numbers 1, 2, 3 … in `order`, in one
   * transaction under the section lock; students not ENROLLED lose their number. The section's
   * sequence is set to the last number given.
   */
  abstract renumberSection(
    tenantId: string,
    data: RenumberSectionData,
    rules: RollNumberRules,
  ): Promise<RenumberSectionResult>;
  /** Sets or removes one year record's roll number under the section lock. */
  abstract updateRollNumber(
    tenantId: string,
    data: UpdateRollNumberData,
    rules: RollNumberRules,
  ): Promise<UpdateRollNumberResult>;
}
