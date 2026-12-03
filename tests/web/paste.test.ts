import { describe, expect, it } from 'vitest';
import { parseGrades } from '../../web/src/lib/paste';

describe('parseGrades', () => {
  it('reads the common shapes a copied gradebook comes in', () => {
    const r = parseGrades([
      'Assignment\tScore\tOut of',            // header: no numbers, skipped
      'Quiz 3\t18\t20',                        // spreadsheet row
      'Lab report: enzymes 45/50',             // slash
      'Unit 2 test    92%',                    // percent
      '11/14/2026\tVocab quiz 4\t9\t10',       // a date column is ignored
      'Participation',                         // no score
    ].join('\n'));
    expect(r.map(x => [x.title, x.earned, x.possible])).toEqual([
      ['Quiz 3', 18, 20], ['Lab report: enzymes', 45, 50], ['Unit 2 test', 92, 100], ['Vocab quiz 4', 9, 10],
    ]);
  });
  it('skips rows where the numbers are not a score', () => {
    expect(parseGrades('Room 204\t2026\t3')).toEqual([]);
  });
});

import { parseSheet, parseCsv, googleFileOf, gradebookScore, SheetError } from '../../supabase/functions/_shared/core/paste';

describe('parseSheet', () => {
  it('reads one row per assignment', () => {
    const r = parseSheet('Assignment,Score,Out of\n"Quiz 3, retake",18,20\nLab report,45/50,\nParticipation,,\n');
    expect(r.map(x => [x.title, x.earned, x.possible])).toEqual([['Quiz 3, retake', 18, 20], ['Lab report', 45, 50]]);
  });
  it('reads one column per assignment with a single row of scores and an Out of row', () => {
    const r = parseSheet('Name,Quiz 1,Quiz 2,Lab 1,Test 1\nOut of,10,10,20,100\nAlex Rivera,9,8,18,88\n');
    expect(r.map(x => [x.title, x.earned, x.possible])).toEqual([['Quiz 1', 9, 10], ['Quiz 2', 8, 10], ['Lab 1', 18, 20], ['Test 1', 88, 100]]);
  });
  it('refuses a whole-class gradebook', () => {
    expect(() => parseSheet('Name,Quiz 1,Quiz 2,Lab 1\nAlex,9,8,18\nSam,7,10,15\n')).toThrow(SheetError);
  });
  it('handles quoted CSV', () => {
    expect(parseCsv('a,"b ""c""",d\n"e\nf",g')).toEqual([['a', 'b "c"', 'd'], ['e\nf', 'g']]);
  });
  it('finds Google file ids in links', () => {
    expect(googleFileOf('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=42')).toEqual({ id: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789', gid: '42', kind: 'sheet' });
    expect(googleFileOf('https://school.gradebook.example/student')).toBeNull();
  });
});

describe('gradebook website copies', () => {
  it('takes the title from the line above a bare score, skipping dates and status words', () => {
    const text = 'Quiz 3\nDue 11/12/2026\nGraded\n18 / 20\nLab report: Osmosis\n45 out of 50 pts\nTerm grade\n92%\nTotal 63/70';
    const r = parseGrades(text);
    expect(r.map(x => [x.title, x.earned, x.possible])).toEqual([['Quiz 3', 18, 20], ['Lab report: Osmosis', 45, 50]]);
  });
  it('drops a repeated row', () => {
    expect(parseGrades('Essay 1\t18\t20\nEssay 1\t18\t20')).toHaveLength(1);
  });
});

describe('finding the teacher\'s gradebook', () => {
  it('scores school gradebook sites and grade sheets, not rubrics or policies', () => {
    expect(gradebookScore('Check your grades', 'https://portals.veracross.com/packer/student')).toBeGreaterThanOrEqual(6);
    expect(gradebookScore('Period 3 Grades', 'https://docs.google.com/spreadsheets/d/1Kx7SpanishIIGradesExample000000000/edit')).toBeGreaterThanOrEqual(6);
    expect(gradebookScore('Essay rubric', 'https://docs.google.com/spreadsheets/d/1Kx7SpanishIIGradesExample000000000/edit')).toBeLessThan(0);
    expect(gradebookScore('Grading policy', 'https://portals.veracross.com/packer')).toBeLessThan(0);
    expect(gradebookScore('Lab data', 'https://docs.google.com/spreadsheets/d/1Kx7SpanishIIGradesExample000000000/edit')).toBeLessThan(6);
  });
});
