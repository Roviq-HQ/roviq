import {
  type DrizzleDB,
  sectionSubjectsLive,
  sectionsLive,
  standardSubjectsLive,
  subjectsLive,
} from '@roviq/database';
import { eq, inArray } from 'drizzle-orm';

/** UDISE+ class codes whose students split into streams, each with its own subjects. */
const STREAM_CLASS_CODES: ReadonlySet<number> = new Set([11, 12]);

const SUBJECT_COLUMNS = {
  id: subjectsLive.id,
  name: subjectsLive.name,
  boardCode: subjectsLive.boardCode,
  type: subjectsLive.type,
  isMandatory: subjectsLive.isMandatory,
  isElective: subjectsLive.isElective,
  electiveGroup: subjectsLive.electiveGroup,
};

/** The subjects of some classes: linked to the whole class, and to single sections of it. */
export interface ClassSubjects {
  standard: ReadonlyArray<ClassSubject & { standardId: string }>;
  section: ReadonlyArray<ClassSubject & { standardId: string; sectionId: string }>;
}

export type ClassSubject = Pick<
  typeof subjectsLive.$inferSelect,
  'id' | 'name' | 'boardCode' | 'type' | 'isMandatory' | 'isElective' | 'electiveGroup'
>;

export interface StudentPlacement {
  standardId: string;
  sectionId: string;
  udiseClassCode: number | null;
}

/** Run inside `withTenant`: RLS keeps every joined table to the one institute. */
export async function classSubjects(
  tx: DrizzleDB,
  standardIds: readonly string[],
): Promise<ClassSubjects> {
  if (standardIds.length === 0) return { standard: [], section: [] };
  const standard = await tx
    .select({ ...SUBJECT_COLUMNS, standardId: standardSubjectsLive.standardId })
    .from(standardSubjectsLive)
    .innerJoin(subjectsLive, eq(subjectsLive.id, standardSubjectsLive.subjectId))
    .where(inArray(standardSubjectsLive.standardId, [...standardIds]));
  const section = await tx
    .select({
      ...SUBJECT_COLUMNS,
      standardId: sectionsLive.standardId,
      sectionId: sectionSubjectsLive.sectionId,
    })
    .from(sectionSubjectsLive)
    .innerJoin(sectionsLive, eq(sectionsLive.id, sectionSubjectsLive.sectionId))
    .innerJoin(subjectsLive, eq(subjectsLive.id, sectionSubjectsLive.subjectId))
    .where(inArray(sectionsLive.standardId, [...standardIds]));
  return { standard, section };
}

/**
 * The subjects a student certainly takes. No table records one student's choice, so:
 *
 * - a subject given to single sections of the class is taken only in those sections;
 * - any other subject of the class is taken by everyone, except in Class 11 and 12, where only
 *   a mandatory one is (the rest differ by stream);
 * - an elective is taken when it is the only one of its group given to the section.
 *
 * `isComplete` is false when a subject of the class could be neither included nor ruled out.
 */
export function subjectsTaken(
  student: StudentPlacement,
  all: ClassSubjects,
): { subjects: ClassSubject[]; isComplete: boolean } {
  const ofSections = all.section.filter((s) => s.standardId === student.standardId);
  const givenToSection = ofSections.filter((s) => s.sectionId === student.sectionId);
  const givenToAnySection = new Set(ofSections.map((s) => s.id));
  const ofWholeClass = all.standard.filter(
    (s) => s.standardId === student.standardId && !givenToAnySection.has(s.id),
  );
  const candidates = [
    ...givenToSection.map((subject) => ({ subject, isGiven: true })),
    ...ofWholeClass.map((subject) => ({ subject, isGiven: false })),
  ];

  const electiveCount = new Map<string, number>();
  for (const s of givenToSection) {
    if (s.isElective && s.electiveGroup) {
      electiveCount.set(s.electiveGroup, (electiveCount.get(s.electiveGroup) ?? 0) + 1);
    }
  }
  const decidedGroups = new Set(
    [...electiveCount].filter(([, count]) => count === 1).map(([group]) => group),
  );

  const subjects: ClassSubject[] = [];
  let isComplete = true;
  for (const { subject, isGiven } of candidates) {
    if (subject.isElective) {
      const { electiveGroup } = subject;
      const isGroupDecided = electiveGroup !== null && decidedGroups.has(electiveGroup);
      if (isGroupDecided && isGiven) subjects.push(subject);
      else if (!isGroupDecided) isComplete = false;
    } else if (isGiven || subject.isMandatory || !isStreamClass(student)) {
      subjects.push(subject);
    } else {
      isComplete = false;
    }
  }
  return { subjects, isComplete };
}

function isStreamClass(student: StudentPlacement): boolean {
  return student.udiseClassCode !== null && STREAM_CLASS_CODES.has(student.udiseClassCode);
}

const BOARD_CODE = /^\d{3}$/;

/**
 * The board codes of the subjects, lowest first, for `limit` cells; none when they do not fit,
 * because which of them the board is told is then the institute's choice. A subject only the
 * institute assesses has no code for the board.
 */
export function boardCodes(subjects: readonly ClassSubject[], limit: number): string[] {
  const codes = new Set<string>();
  for (const { boardCode, type } of subjects) {
    const code = boardCode?.trim() ?? '';
    if (type !== 'INTERNAL_ASSESSMENT' && BOARD_CODE.test(code)) codes.add(code);
  }
  return codes.size > limit ? [] : [...codes].sort();
}
