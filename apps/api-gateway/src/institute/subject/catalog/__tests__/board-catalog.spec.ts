import { describe, expect, it } from 'vitest';
import {
  catalogBoards,
  catalogNames,
  catalogSubjects,
  parseBoardCatalog,
} from '../board-catalog.ts';

const subject = {
  name: 'Physics',
  shortName: 'Phy',
  boardCode: '042',
  type: 'ACADEMIC',
  isMandatory: false,
  hasPractical: true,
  theoryMax: 70,
  practicalMax: 30,
  internalMax: 0,
};
const file = (subjects: unknown[], extra: object = {}) =>
  JSON.stringify({
    board: 'CBSE',
    standards: [{ name: 'Class 11', numericOrder: 11, subjects }],
    ...extra,
  });

describe('board catalogs', () => {
  it('holds the three boards, every file valid', () => {
    expect(catalogBoards()).toEqual(['BSEH', 'CBSE', 'RBSE']);
    for (const board of catalogBoards()) {
      for (const level of [9, 10, 11, 12]) {
        expect(catalogSubjects([board], level).length).toBeGreaterThan(0);
      }
    }
  });

  it('gives a key that names the board and the subject, unique in the class', () => {
    const entries = catalogSubjects(['CBSE', 'BSEH'], 11);
    expect(new Set(entries.map((entry) => entry.key)).size).toBe(entries.length);
    expect(entries.find((entry) => entry.key === 'CBSE:Physics')).toMatchObject({
      board: 'CBSE',
      boardCode: '042',
      theoryMax: 70,
      isElective: false,
      electiveGroup: null,
    });
  });

  it('knows every name of a board, at any level', () => {
    expect(catalogNames('CBSE').has('mathematics standard')).toBe(true);
    expect(catalogNames('CBSE').has('mathematics')).toBe(true);
    expect(catalogNames('ICSE').size).toBe(0);
  });

  it('holds nothing for a level or a board without a catalog', () => {
    expect(catalogSubjects(['CBSE'], 5)).toEqual([]);
    expect(catalogSubjects(['ICSE'], 10)).toEqual([]);
    expect(catalogSubjects([], 10)).toEqual([]);
  });

  it.each([
    ['a board that does not exist', file([subject], { board: 'XYZ' })],
    ['a repeated subject', file([subject, { ...subject, boardCode: '043' }])],
    ['a name repeated but for case and spaces', file([subject, { ...subject, name: 'PHYSICS ' }])],
    ['an unknown type', file([{ ...subject, type: 'OTHER' }])],
    [
      'a short name longer than a subject may have',
      file([{ ...subject, shortName: 'x'.repeat(11) }]),
    ],
    ['negative marks', file([{ ...subject, theoryMax: -1 }])],
    ['a property nobody reads', file([{ ...subject, marks: 100 }])],
  ])('refuses a file with %s', (_what, json) => {
    expect(() => parseBoardCatalog(json)).toThrow();
  });

  it('takes a file without those faults', () => {
    expect(parseBoardCatalog(file([subject])).board).toBe('CBSE');
  });
});
