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
