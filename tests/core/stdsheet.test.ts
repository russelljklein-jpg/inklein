import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { codesIn, parseStandardsSheet } from '../../supabase/functions/_shared/core/stdsheet';
import { SKILL_SYSTEMS } from '../../supabase/functions/_shared/core/skills';

const bioSheet = readFileSync(new URL('../server/fixtures/bio-gradebook.csv', import.meta.url), 'utf8');
const me = { names: ['Russell Klein'], emails: ['ruklein@packer.edu'] };

describe('a Bio standards gradebook', () => {
  it('reads every scored column as one standard score, and the teacher\'s own summary', () => {
    const r = parseStandardsSheet(bioSheet, SKILL_SYSTEMS.bio, me)!;
    expect(r.scores.map(s => [s.standard, s.title, s.level, s.code])).toEqual([
      ['Collaboration', 'Reflection on LC #2', '4', '1.4'],
      ['Collaboration', 'Class Discussion #1', '3', '1.1'],
      ['Collaboration', 'Group Presentation', '4', '1.1'],
      ['Problem Solving', 'Learning Check 3', '4', '2.2'],
      ['Problem Solving', 'Microscope Plan', '2', '2.2'],
      ['Problem Solving', 'Learning Check #4', '4', '2.2'],
      ['Problem Solving', 'classificat model', '4', '2.1'],
      ['Investigation', 'Learning Check #2', '4', '3.2'],
      ['Investigation', 'Learning Check #3', '3', '3.4'],
      ['Investigation', 'Microscope Lab', '4', '3.4'],
      ['Investigation', 'Microscope Lab', '4', '3.4'],
      ['Investigation', 'Learning Check 4', '3', '3.4'],
      ['Data Analysis', 'Learning Check #2', '3', '4.3'],
      ['Data Analysis', 'Microscope Lab', '3', '4.3'],
      ['Data Analysis', 'Microscope Lab', '3', '4.3'],
      ['Data Analysis', 'Classification', '3', '4.2'],
    ]);
    // Two columns for the same work on the same standard stay two scores.
    expect(new Set(r.scores.map(s => s.key)).size).toBe(16);
    expect(r.official).toEqual({ levels: { Collaboration: '4', 'Problem Solving': '4', Investigation: '4', 'Data Analysis': '3' }, letter: 'A', from: 'the gradebook\'s skill modes' });
  });
  it('a blank cell is no score, and someone else\'s sheet is refused', () => {
    const scoreLine = bioSheet.split('\n').find(l => /^"?Klein, Russell"?,4,3,4,/.test(l))!;
    const blanked = bioSheet.replace(scoreLine, scoreLine.replace(/^("?Klein, Russell"?),4,3,4,/, '$1,,3,4,'));
    expect(parseStandardsSheet(blanked, SKILL_SYSTEMS.bio, me)!.scores.find(s => s.title === 'Reflection on LC #2')).toBeUndefined();
    expect(() => parseStandardsSheet(bioSheet + scoreLine.replace('Klein, Russell', 'Adams, Jo') + '\n', SKILL_SYSTEMS.bio, { names: ['Pat Lee'], emails: [] })).toThrow(/couldn't find your row/);
  });
  it('codes in a Classroom title', () => {
    expect([...codesIn('Microscope Lab- Classifying Cells [3.4, 4.3]')]).toEqual(['3.4', '4.3']);
    expect([...codesIn('Classification Project (1.1, 4.2)')]).toEqual(['1.1', '4.2']);
    expect([...codesIn('Unit 2 test')]).toEqual([]);
  });
});
