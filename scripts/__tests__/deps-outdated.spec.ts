import { describe, expect, it } from 'vitest';
import { isMajorBump, parseOutdated } from '../lib/deps';

const ENTRY = { current: '1.0.0', latest: '1.1.0', wanted: '1.1.0' };

describe('parseOutdated', () => {
  it('should read the JSON that follows pnpm warnings', () => {
    const stdout = ` WARN  GET https://registry.npmjs.org/left-pad took 11536ms\n${JSON.stringify(
      { 'left-pad': ENTRY },
      null,
      2,
    )}\n`;

    expect(Object.keys(parseOutdated(stdout))).toEqual(['left-pad']);
  });

  it('should return nothing for empty output', () => {
    expect(parseOutdated('\n')).toEqual({});
  });

  it('should refuse output that holds no JSON object', () => {
    expect(() => parseOutdated(' ERR_PNPM_FETCH registry unreachable')).toThrow(
      /printed no JSON object: ERR_PNPM_FETCH/,
    );
  });
});

describe('isMajorBump', () => {
  it.each([
    ['1.2.3', '2.0.0', true],
    ['1.2.3', '1.9.0', false],
    ['0.1.0', '0.3.0', true],
    ['0.5.21', '0.5.24', false],
    ['0.9.0', '1.0.0', true],
  ])('should read %s to %s as breaking: %s', (from, to, breaking) => {
    expect(isMajorBump(from, to)).toBe(breaking);
  });
});
