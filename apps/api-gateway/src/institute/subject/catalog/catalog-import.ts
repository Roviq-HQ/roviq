import { CatalogSubjectStatus } from '@roviq/common-types';
import type { CatalogSubject } from './board-catalog';

/** A subject of the institute, as far as it decides what an import does. */
export interface InstituteSubject {
  id: string;
  name: string;
  boardCode: string | null;
  isInClass: boolean;
}

export type CatalogImportPlan =
  | { kind: 'unknown_key' }
  | {
      kind: 'ok';
      create: CatalogSubject[];
      /** Subjects of the institute that the class gets. */
      linkIds: string[];
      alreadyInClass: number;
    };

const normalized = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The institute's subject that a catalog entry stands for: the same name, or the same board code.
 * Of several, one the class has, then the closest, then the oldest.
 */
export function existingSubject<T extends InstituteSubject>(
  entry: Pick<CatalogSubject, 'name' | 'boardCode'>,
  subjects: readonly T[],
): T | null {
  const closeness = (subject: T) => {
    const sameName = normalized(subject.name) === normalized(entry.name);
    const sameCode = entry.boardCode !== null && subject.boardCode?.trim() === entry.boardCode;
    return (sameName ? 2 : 0) + (sameCode ? 1 : 0);
  };
  const [best] = subjects
    .map((subject) => ({ subject, closeness: closeness(subject) }))
    .filter((candidate) => candidate.closeness > 0)
    .sort(
      (a, b) =>
        Number(b.subject.isInClass) - Number(a.subject.isInClass) ||
        b.closeness - a.closeness ||
        (a.subject.id < b.subject.id ? -1 : 1),
    );
  return best?.subject ?? null;
}

export function catalogStatus(existing: InstituteSubject | null): CatalogSubjectStatus {
  if (!existing) return CatalogSubjectStatus.NEW;
  return existing.isInClass ? CatalogSubjectStatus.IN_CLASS : CatalogSubjectStatus.IN_INSTITUTE;
}

/** What importing the chosen entries does. A key outside `catalog` refuses all of them. */
export function planCatalogImport(
  keys: readonly string[],
  catalog: readonly CatalogSubject[],
  subjects: readonly InstituteSubject[],
): CatalogImportPlan {
  const byKey = new Map(catalog.map((entry) => [entry.key, entry]));
  const known = [...subjects];
  const create: CatalogSubject[] = [];
  const linkIds: string[] = [];
  let alreadyInClass = 0;
  for (const key of new Set(keys)) {
    const entry = byKey.get(key);
    if (!entry) return { kind: 'unknown_key' };
    const existing = existingSubject(entry, known);
    if (!existing) {
      create.push(entry);
      // Two boards may name the same subject: the second entry is the first one's subject.
      known.push({ id: '', name: entry.name, boardCode: entry.boardCode, isInClass: true });
    } else if (existing.isInClass) {
      alreadyInClass += 1;
    } else {
      linkIds.push(existing.id);
      known.splice(known.indexOf(existing), 1, { ...existing, isInClass: true });
    }
  }
  return { kind: 'ok', create, linkIds, alreadyInClass };
}
