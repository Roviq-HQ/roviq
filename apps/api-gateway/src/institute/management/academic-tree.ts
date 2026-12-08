import {
  academicYearsLive,
  type DrizzleDB,
  type sections,
  sectionsLive,
  type standardSubjects,
  standardSubjectsLive,
  type standards,
  standardsLive,
  type subjects,
  subjectsLive,
} from '@roviq/database';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { AcademicTreeModel } from './models/academic-tree.model.ts';

type StandardRow = Pick<
  typeof standards.$inferSelect,
  'id' | 'name' | 'numericOrder' | 'department'
>;
type SectionRow = Pick<typeof sections.$inferSelect, 'id' | 'name' | 'stream' | 'standardId'>;
type SubjectRow = Pick<
  typeof subjects.$inferSelect,
  'id' | 'name' | 'shortName' | 'boardCode' | 'type'
>;

/** The rows of an institute's active academic year, or of its most recent one. */
export type AcademicTreeRows =
  | { academicYearId: null }
  | {
      academicYearId: string;
      academicYearLabel: string;
      standards: StandardRow[];
      sections: SectionRow[];
      standardSubjects: Pick<typeof standardSubjects.$inferSelect, 'subjectId' | 'standardId'>[];
      subjects: SubjectRow[];
    };

/**
 * Reads the rows of the tree in the caller's transaction: as the platform or as the institute's
 * reseller, whose row-level security decides whether the institute is visible. Only what the
 * tree shows is read: no class teacher and no strength.
 */
export async function readAcademicTreeRows(
  tx: DrizzleDB,
  instituteId: string,
): Promise<AcademicTreeRows> {
  const [year] = await tx
    .select({ id: academicYearsLive.id, label: academicYearsLive.label })
    .from(academicYearsLive)
    .where(eq(academicYearsLive.tenantId, instituteId))
    .orderBy(desc(academicYearsLive.isActive), desc(academicYearsLive.startDate))
    .limit(1);
  if (!year) return { academicYearId: null };
  const academicYearId = year.id;

  const standardRows = await tx
    .select({
      id: standardsLive.id,
      name: standardsLive.name,
      numericOrder: standardsLive.numericOrder,
      department: standardsLive.department,
    })
    .from(standardsLive)
    .where(
      and(
        eq(standardsLive.tenantId, instituteId),
        eq(standardsLive.academicYearId, academicYearId),
      ),
    )
    .orderBy(asc(standardsLive.numericOrder), asc(standardsLive.id));
  const sectionRows = await tx
    .select({
      id: sectionsLive.id,
      name: sectionsLive.name,
      stream: sectionsLive.stream,
      standardId: sectionsLive.standardId,
    })
    .from(sectionsLive)
    .where(
      and(eq(sectionsLive.tenantId, instituteId), eq(sectionsLive.academicYearId, academicYearId)),
    )
    .orderBy(asc(sectionsLive.displayOrder), asc(sectionsLive.name), asc(sectionsLive.id));
  const standardIds = standardRows.map((standard) => standard.id);
  const standardSubjectRows =
    standardIds.length === 0
      ? []
      : await tx
          .select({
            subjectId: standardSubjectsLive.subjectId,
            standardId: standardSubjectsLive.standardId,
          })
          .from(standardSubjectsLive)
          .where(
            and(
              eq(standardSubjectsLive.tenantId, instituteId),
              inArray(standardSubjectsLive.standardId, standardIds),
            ),
          );
  const subjectRows = await tx
    .select({
      id: subjectsLive.id,
      name: subjectsLive.name,
      shortName: subjectsLive.shortName,
      boardCode: subjectsLive.boardCode,
      type: subjectsLive.type,
    })
    .from(subjectsLive)
    .where(eq(subjectsLive.tenantId, instituteId))
    .orderBy(asc(subjectsLive.name), asc(subjectsLive.id));

  return {
    academicYearId,
    academicYearLabel: year.label,
    standards: standardRows,
    sections: sectionRows,
    standardSubjects: standardSubjectRows,
    subjects: subjectRows,
  };
}

/** Standards with their sections and subjects; a link to a subject that is gone is left out. */
export function buildAcademicTree(instituteId: string, rows: AcademicTreeRows): AcademicTreeModel {
  if (rows.academicYearId === null) {
    return { instituteId, academicYearId: null, academicYearLabel: null, standards: [] };
  }

  const linked = new Set(rows.standardSubjects.map((l) => `${l.standardId}:${l.subjectId}`));

  return {
    instituteId,
    academicYearId: rows.academicYearId,
    academicYearLabel: rows.academicYearLabel,
    standards: rows.standards.map((standard) => ({
      id: standard.id,
      name: standard.name,
      department: standard.department ?? null,
      sections: rows.sections
        .filter((section) => section.standardId === standard.id)
        .map(({ id, name, stream }) => ({
          id,
          name,
          stream: (stream as Record<string, unknown> | null) ?? null,
        })),
      subjects: rows.subjects
        .filter((subject) => linked.has(`${standard.id}:${subject.id}`))
        .map(({ id, name, shortName, boardCode, type }) => ({
          id,
          name,
          shortName,
          boardCode,
          type,
        })),
    })),
  };
}
