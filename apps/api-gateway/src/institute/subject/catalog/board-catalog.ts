import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BOARD_TYPE_VALUES, type BoardType, SUBJECT_TYPE_VALUES } from '@roviq/common-types';
import { z } from 'zod';

const CATALOG_DIR = join(import.meta.dirname, '..', '..', '..', 'assets', 'board-catalogs');
const CATALOG_FILES = ['bseh.json', 'cbse.json', 'rbse.json'] as const;

const marks = z.int().min(0);

const catalogSubjectSchema = z.strictObject({
  name: z.string().trim().min(1),
  // The limit of CreateSubjectInput.shortName.
  shortName: z.string().min(1).max(10),
  boardCode: z.string().min(1).nullable(),
  type: z.enum(SUBJECT_TYPE_VALUES),
  isMandatory: z.boolean(),
  hasPractical: z.boolean(),
  theoryMax: marks,
  practicalMax: marks,
  internalMax: marks,
  isElective: z.boolean().default(false),
  electiveGroup: z.string().min(1).nullable().default(null),
});

/** A name without the differences that do not make another subject: case and spaces. */
export const normalizedName = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

const noRepeats = <T>(items: readonly T[], keyOf: (item: T) => unknown) =>
  new Set(items.map(keyOf)).size === items.length;

const catalogSchema = z.strictObject({
  board: z.enum(BOARD_TYPE_VALUES),
  standards: z
    .array(
      z.strictObject({
        name: z.string().min(1),
        // The class level, as `standards.numeric_order` stores it.
        numericOrder: z.int(),
        subjects: z
          .array(catalogSubjectSchema)
          .refine(
            (subjects) => noRepeats(subjects, (subject) => normalizedName(subject.name)),
            'repeated name',
          ),
      }),
    )
    .refine((classes) => noRepeats(classes, (entry) => entry.numericOrder), 'repeated class'),
});

type BoardCatalog = z.infer<typeof catalogSchema>;

/** A subject of a board's catalog for one class. */
export type CatalogSubject = z.infer<typeof catalogSubjectSchema> & {
  /** Names the entry within its class level: the board and the subject's name. */
  key: string;
  board: BoardType;
};

let loaded: ReadonlyMap<BoardType, BoardCatalog> | null = null;

/** Read and checked once: a wrong file fails every use of the catalog, not one row of it. */
function catalogs(): ReadonlyMap<BoardType, BoardCatalog> {
  loaded ??= new Map(
    CATALOG_FILES.map((file) => {
      const catalog = parseBoardCatalog(readFileSync(join(CATALOG_DIR, file), 'utf8'));
      return [catalog.board, catalog];
    }),
  );
  return loaded;
}

export function parseBoardCatalog(json: string): BoardCatalog {
  return catalogSchema.parse(JSON.parse(json));
}

/** The boards that have a catalog. */
export function catalogBoards(): BoardType[] {
  return [...catalogs().keys()];
}

/** The normalized names of every subject in a board's catalog, at any level. */
export function catalogNames(board: BoardType): ReadonlySet<string> {
  return new Set(
    catalogs()
      .get(board)
      ?.standards.flatMap((standard) => standard.subjects)
      .map((subject) => normalizedName(subject.name)),
  );
}

/** What the catalogs of these boards hold for a class level, board by board. */
export function catalogSubjects(boards: readonly BoardType[], level: number): CatalogSubject[] {
  return boards.flatMap((board) => {
    const entry = catalogs()
      .get(board)
      ?.standards.find((standard) => standard.numericOrder === level);
    return (entry?.subjects ?? []).map((subject) => ({
      ...subject,
      board,
      key: `${board}:${subject.name}`,
    }));
  });
}
