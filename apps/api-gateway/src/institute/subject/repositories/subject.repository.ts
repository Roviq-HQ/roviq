import type { CatalogImportPlan } from '../catalog/catalog-import.ts';
import type {
  CatalogContext,
  CatalogContextResult,
  CatalogImportResult,
  CreateSubjectData,
  CreateSubjectResult,
  SectionSubjectLink,
  SubjectLinkResult,
  SubjectNameOption,
  SubjectRecord,
  UpdateSubjectData,
} from './types.ts';

export abstract class SubjectRepository {
  abstract findById(id: string): Promise<SubjectRecord | null>;
  abstract findAll(): Promise<SubjectRecord[]>;
  abstract findByStandard(standardId: string): Promise<SubjectRecord[]>;
  /** The live links of the standard's live sections to live subjects the standard teaches. */
  abstract findSectionLinks(standardId: string): Promise<SectionSubjectLink[]>;
  abstract findByAcademicYear(academicYearId: string): Promise<SubjectNameOption[]>;
  /**
   * Reads every standard and section id under the caller's institute before any insert; each
   * section must be of one of the standards.
   */
  abstract create(data: CreateSubjectData): Promise<CreateSubjectResult>;
  abstract findCatalogContext(standardId: string): Promise<CatalogContextResult>;
  /**
   * Writes what `plan` decides, in one transaction; `plan` sees the state it writes on, because
   * the imports of one institute run one after another.
   */
  abstract importFromCatalog(
    standardId: string,
    plan: (context: CatalogContext) => CatalogImportPlan,
  ): Promise<CatalogImportResult>;
  abstract update(id: string, data: UpdateSubjectData): Promise<SubjectRecord>;
  abstract softDelete(id: string): Promise<void>;
  /** The four link methods read both ids under the caller's institute before writing. */
  abstract assignToStandard(subjectId: string, standardId: string): Promise<SubjectLinkResult>;
  /** Also removes the subject from the standard's sections, in the same transaction. */
  abstract removeFromStandard(subjectId: string, standardId: string): Promise<SubjectLinkResult>;
  /** The section's standard must teach the subject. */
  abstract assignToSection(subjectId: string, sectionId: string): Promise<SubjectLinkResult>;
  abstract removeFromSection(subjectId: string, sectionId: string): Promise<SubjectLinkResult>;
}
