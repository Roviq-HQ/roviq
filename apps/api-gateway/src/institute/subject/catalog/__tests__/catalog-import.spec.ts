import { describe, expect, it } from 'vitest';
import type { CatalogSubject } from '../board-catalog.ts';
import { existingSubject, type InstituteSubject, planCatalogImport } from '../catalog-import.ts';

function entry(name: string, boardCode: string | null = null, board = 'CBSE'): CatalogSubject {
  return {
    key: `${board}:${name}`,
    board: board as CatalogSubject['board'],
    name,
    shortName: name.slice(0, 5),
    boardCode,
    type: 'ACADEMIC',
    isMandatory: false,
    hasPractical: false,
    theoryMax: 80,
    practicalMax: 0,
    internalMax: 20,
    isElective: false,
    electiveGroup: null,
  };
}

function own(
  id: string,
  name: string,
  boardCode: string | null = null,
  isInClass = false,
): InstituteSubject {
  return { id, name, boardCode, isInClass };
}

describe('existingSubject', () => {
  const physics = entry('Physics', '042');

  it('finds the same name whatever its case and spaces, and the same code under another name', () => {
    expect(existingSubject(physics, [own('1', '  physics ')])?.id).toBe('1');
    expect(existingSubject(physics, [own('1', 'Bhautiki', ' 042 ')])?.id).toBe('1');
    expect(existingSubject(entry('Social  Science'), [own('1', 'Social Science')])?.id).toBe('1');
  });

  it.each([
    ['Mathematics', 'Mathematics Standard'],
    ['Mathematics Standard', ' mathematics '],
  ])('does not take %s for another subject of the board with its code, %s', (name, ownName) => {
    expect(existingSubject(entry(name, '041'), [own('1', ownName, '041', true)])).toBeNull();
  });

  it('does not take two missing codes for the same code', () => {
    expect(existingSubject(entry('Hindi'), [own('1', 'English')])).toBeNull();
    expect(existingSubject(physics, [own('1', 'Chemistry', '043')])).toBeNull();
  });

  it('prefers the one in the class, then both matches, then the name, then the oldest', () => {
    const both = own('4', 'Physics', '042');
    const name = own('3', 'Physics');
    const code = own('2', 'Phy', '042');
    const older = own('1', 'Phy', '042');
    expect(existingSubject(physics, [code, name, both])?.id).toBe('4');
    expect(existingSubject(physics, [code, name])?.id).toBe('3');
    expect(existingSubject(physics, [code, older])?.id).toBe('1');
    expect(existingSubject(physics, [both, { ...code, isInClass: true }])?.id).toBe('2');
  });
});

describe('planCatalogImport', () => {
  const catalog = [
    entry('Physics', '042'),
    entry('Chemistry', '043'),
    entry('Physics', null, 'BSEH'),
  ];

  it('creates, links and counts what the class has', () => {
    const plan = planCatalogImport(['CBSE:Physics', 'CBSE:Chemistry'], catalog, [
      own('1', 'Chemistry', '043'),
    ]);
    expect(plan).toEqual({ kind: 'ok', create: [catalog[0]], linkIds: ['1'], alreadyInClass: 0 });
    expect(
      planCatalogImport(['CBSE:Chemistry'], catalog, [own('1', 'Chemistry', '043', true)]),
    ).toEqual({ kind: 'ok', create: [], linkIds: [], alreadyInClass: 1 });
  });

  it('refuses all of them for one key outside the catalog', () => {
    expect(planCatalogImport(['CBSE:Physics', 'RBSE:Physics'], catalog, [])).toEqual({
      kind: 'unknown_key',
    });
  });

  it('makes one subject of one name in two boards, and of a key sent twice', () => {
    const plan = planCatalogImport(['CBSE:Physics', 'BSEH:Physics', 'CBSE:Physics'], catalog, []);
    expect(plan).toEqual({ kind: 'ok', create: [catalog[0]], linkIds: [], alreadyInClass: 1 });
    const linked = planCatalogImport(['CBSE:Physics', 'BSEH:Physics'], catalog, [
      own('1', 'Physics', '042'),
    ]);
    expect(linked).toEqual({ kind: 'ok', create: [], linkIds: ['1'], alreadyInClass: 1 });
  });
});
