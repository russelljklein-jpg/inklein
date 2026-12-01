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

import { parseSheet, parseCsv, googleFileOf, SheetError } from '../../supabase/functions/_shared/core/paste';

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
