import { describe, expect, it } from 'vitest';
import {
  boardCodes,
  type ClassSubject,
  type ClassSubjects,
  subjectsTaken,
} from '../repositories/class-subjects.ts';

const STANDARD = 'std';
const SECTION = 'sec-a';
const placement = { standardId: STANDARD, sectionId: SECTION, udiseClassCode: 9 };

function subject(name: string, overrides: Partial<ClassSubject> = {}): ClassSubject {
  return {
    id: name,
    name,
    boardCode: null,
    type: 'ACADEMIC',
    isMandatory: false,
    isElective: false,
    electiveGroup: null,
    ...overrides,
  };
}

function classOf(
  standard: ClassSubject[],
  section: Array<[ClassSubject, sectionId: string]> = [],
): ClassSubjects {
  return {
    standard: standard.map((s) => ({ ...s, standardId: STANDARD })),
    section: section.map(([s, sectionId]) => ({ ...s, standardId: STANDARD, sectionId })),
  };
}

const namesOf = (result: ReturnType<typeof subjectsTaken>) => result.subjects.map((s) => s.name);

describe('subjectsTaken', () => {
  it('should include every non-elective subject of the class', () => {
    const result = subjectsTaken(placement, classOf([subject('Maths'), subject('Hindi')]));
    expect(namesOf(result)).toEqual(['Maths', 'Hindi']);
    expect(result.isComplete).toBe(true);
  });

  it('should keep a subject given to single sections out of the other sections', () => {
    const french = subject('French');
    const all = classOf([french, subject('Maths')], [[french, 'sec-b']]);
    expect(namesOf(subjectsTaken(placement, all))).toEqual(['Maths']);
    expect(namesOf(subjectsTaken({ ...placement, sectionId: 'sec-b' }, all))).toEqual([
      'French',
      'Maths',
    ]);
    expect(subjectsTaken(placement, all).isComplete).toBe(true);
  });

  it('should not repeat a subject linked to both the class and the section', () => {
    const maths = subject('Maths');
    expect(namesOf(subjectsTaken(placement, classOf([maths], [[maths, SECTION]])))).toEqual([
      'Maths',
    ]);
  });

  it('should leave an elective nobody was given undecided', () => {
    const result = subjectsTaken(
      placement,
      classOf([subject('Maths'), subject('Music', { isElective: true, electiveGroup: 'arts' })]),
    );
    expect(namesOf(result)).toEqual(['Maths']);
    expect(result.isComplete).toBe(false);
  });

  it('should include the only elective of its group given to the section, and rule out the rest', () => {
    const basic = subject('Basic', { isElective: true, electiveGroup: 'level' });
    const standard = subject('Standard', { isElective: true, electiveGroup: 'level' });
    const result = subjectsTaken(placement, classOf([basic, standard], [[basic, SECTION]]));
    expect(namesOf(result)).toEqual(['Basic']);
    expect(result.isComplete).toBe(true);
  });

  it('should include none of two electives of one group given to the section', () => {
    const basic = subject('Basic', { isElective: true, electiveGroup: 'level' });
    const standard = subject('Standard', { isElective: true, electiveGroup: 'level' });
    const result = subjectsTaken(
      placement,
      classOf(
        [],
        [
          [basic, SECTION],
          [standard, SECTION],
        ],
      ),
    );
    expect(result.subjects).toEqual([]);
    expect(result.isComplete).toBe(false);
  });

  it('should leave an elective of no group undecided even when the section has it', () => {
    const music = subject('Music', { isElective: true });
    const result = subjectsTaken(placement, classOf([], [[music, SECTION]]));
    expect(result.subjects).toEqual([]);
    expect(result.isComplete).toBe(false);
  });

  it.each([11, 12])('should take only mandatory or section subjects in Class %i', (code) => {
    const physics = subject('Physics');
    const accounts = subject('Accounts');
    const result = subjectsTaken(
      { ...placement, udiseClassCode: code },
      classOf([subject('English', { isMandatory: true }), physics, accounts], [[physics, SECTION]]),
    );
    expect(namesOf(result)).toEqual(['Physics', 'English']);
    expect(result.isComplete).toBe(false);
  });

  it('should ignore another class', () => {
    const other = { ...subject('Physics'), standardId: 'other-std' };
    expect(subjectsTaken(placement, { standard: [other], section: [] }).subjects).toEqual([]);
  });
});

describe('boardCodes', () => {
  it('should list three-digit codes once each, lowest first', () => {
    const codes = boardCodes(
      [
        subject('English', { boardCode: '184' }),
        subject('Maths', { boardCode: ' 041 ' }),
        subject('Maths again', { boardCode: '041' }),
        subject('Odd', { boardCode: 'CBSE-086' }),
        subject('None'),
        subject('Conduct', { boardCode: '500', type: 'INTERNAL_ASSESSMENT' }),
      ],
      7,
    );
    expect(codes).toEqual(['041', '184']);
  });

  it('should list none when they do not fit', () => {
    const three = ['041', '086', '184'].map((boardCode) => subject(boardCode, { boardCode }));
    expect(boardCodes(three, 3)).toHaveLength(3);
    expect(boardCodes(three, 2)).toEqual([]);
  });
});
