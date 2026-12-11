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

import { looksLikeGradebook, publishedCsvOf, whoForms } from '../../supabase/functions/_shared/core/paste';

describe('teacher gradebooks with the whole class', () => {
  const me = { names: ['Russell Klein'], emails: ['rklein@packer.edu'] };
  it('reads only your row, found by your name however it is written', () => {
    const sheet = 'Last,First,Quiz 1,Quiz 2,Lab 1\nOut of,,10,10,20\nAdams,Jo,7,8,15\nKlein,Russell,9,10,18\nZhou,Mia,10,9,19\n';
    expect(parseSheet(sheet, me).map(p => [p.title, p.earned, p.possible])).toEqual([['Quiz 1', 9, 10], ['Quiz 2', 10, 10], ['Lab 1', 18, 20]]);
    expect(parseSheet('Student,Quiz 1,Quiz 2,Lab 1\nKlein, Russell,9,10,18\nAdams, Jo,7,8,15\n'.replace('Klein, Russell', '"Klein, Russell"').replace('Adams, Jo', '"Adams, Jo"'), me)[0]).toMatchObject({ title: 'Quiz 1', earned: 9 });
    expect(parseSheet('Email,Quiz 1,Quiz 2,Lab 1\njadams@packer.edu,7,8,15\nrklein@packer.edu,9,10,18\n', me)[2]).toMatchObject({ title: 'Lab 1', earned: 18, possible: 100 });
  });
  it('reads your column when each student has a column', () => {
    expect(parseSheet('Assignment,Out of,Jo Adams,Russell Klein\nQuiz 1,10,7,9\nLab 1,20,15,18\nAverage,,80%,90%\n', me).map(p => [p.title, p.earned, p.possible])).toEqual([['Quiz 1', 9, 10], ['Lab 1', 18, 20]]);
  });
  it('refuses a class sheet without your row, and never hands back anyone else\'s', () => {
    expect(() => parseSheet('Name,Quiz 1,Quiz 2,Lab 1\nJo Adams,7,8,15\nMia Zhou,10,9,19\n', me)).toThrow(SheetError);
    expect(() => parseSheet('Name,Quiz 1,Quiz 2,Lab 1\nRussell Klein,7,8,15\nRussell Klein,10,9,19\n', me)).toThrow(SheetError);
  });
  it('knows a gradebook from a homework calendar', () => {
    expect(looksLikeGradebook('Name,Quiz 1,Quiz 2,Lab 1\nJo Adams,7,8,15\nMia Zhou,10,9,19\n')).toBe(true);
    expect(looksLikeGradebook('Assignment,Score,Out of\nLab 1,18,20\nQuiz 2,9,10\n')).toBe(true);
    expect(looksLikeGradebook('Date,In class,Homework\nMon 1/11,Intro,Read ch. 18\nWed 1/13,Riis,Annotate\n')).toBe(false);
    expect(looksLikeGradebook('Unit,Topic,Days\n1,Cells,10\n2,Genetics,12\n3,Evolution,9\n')).toBe(false);
  });
  it('names you every common way, and finds a published sheet\'s CSV', () => {
    expect([...whoForms(me)]).toEqual(expect.arrayContaining(['russell klein', 'klein russell', 'rklein@packer.edu', 'rklein']));
    expect(publishedCsvOf('https://docs.google.com/spreadsheets/d/e/2PACX-1vQabcdefghijklmnopqrstuvwxyz/pubhtml?gid=123')).toBe('https://docs.google.com/spreadsheets/d/e/2PACX-1vQabcdefghijklmnopqrstuvwxyz/pub?output=csv&gid=123');
    expect(publishedCsvOf('https://docs.google.com/spreadsheets/d/1abc/edit')).toBeNull();
  });
});

import { dayOfCell } from '../../supabase/functions/_shared/core/paste';
describe('days in a teacher\'s sheet', () => {
  it('reads the usual ways a day is written, and puts a bare month/day in the right school year', () => {
    expect(['2026-10-02', '10/2/2026', '10/2/26', 'Oct 2, 2026', 'Fri Oct 2', '10/2'].map(d => dayOfCell(d, '2026-12-09'))).toEqual(Array(6).fill('2026-10-02'));
    expect(dayOfCell('2/3', '2026-12-09')).toBe('2027-02-03');
    expect(dayOfCell('2/3', '2027-03-01')).toBe('2027-02-03');
    expect(dayOfCell('soon', '2026-12-09')).toBeNull();
  });
});

describe('a Bio class\'s sheet', () => {
  it('bare scores are out of 4 and level codes count', () => {
    const me = { names: ['Russell Klein'], emails: [] };
    const sheet = 'Student,Microscope Lab [3.4],Classification Project (1.1),CER (4.2)\nRussell Klein,ME,3,EE (4)\nJo Adams,AE,2,DS\n';
    expect(parseSheet(sheet, me, '2026-12-10', { outOf: 4, codes: 'bio' }).map(p => [p.title, p.earned, p.possible]))
      .toEqual([['Microscope Lab [3.4]', 3, 4], ['Classification Project (1.1)', 3, 4], ['CER (4.2)', 4, 4]]);
    expect(looksLikeGradebook(sheet)).toBe(true);
  });
});

describe('a World Language class\'s sheet', () => {
  it('reads EE+, ME, AE+ as levels, not as points out of 100', () => {
    const me = { names: ['Russell Klein'], emails: [] };
    const sheet = 'Student,Lectura: cuento,Escritura: ensayo,Conversación oral,Escucha: podcast\nRussell Klein,EE+,ME,AE+,EE\nJo Adams,AE,DS+,IE,ME\n';
    expect(parseSheet(sheet, me, '2026-12-10', { outOf: 100, codes: 'language' }).map(p => [p.title, p.earned, p.possible]))
      .toEqual([['Lectura: cuento', 100, 100], ['Escritura: ensayo', 90, 100], ['Conversación oral', 86, 100], ['Escucha: podcast', 96, 100]]);
    expect(looksLikeGradebook(sheet)).toBe(true);
  });
});
