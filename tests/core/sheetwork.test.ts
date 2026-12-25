import { describe, expect, it } from 'vitest';
import { isRawRow, planWork, type ExistingWork } from '../../supabase/functions/_shared/core/coursedocs';
import { sheetWork } from '../../supabase/functions/_shared/core/sheetwork';
import { toCsv } from '../../supabase/functions/_shared/gdocs';

const today = '2026-12-25';
const me = { names: ['Sam Student'], className: 'Research' };
const read = (rows: unknown[][], who = me) => sheetWork([{ title: 'Semester 1', text: toCsv(rows) }], today, 2026, null, who);
const list = (rows: unknown[][], who = me) => read(rows, who).work.map(w => [w.title, w.due]);

// A schedule for every section at once: names, meetings and work periods, and now and then something due.
const BANDS = [
  ['', '', '', '', '', 'Ms. One', 'Mr. Two', 'Ms. One'],
  ['Cycle #', 'Cycle Day', 'Day', 'Date', 'All Bands', 'A', 'B', 'E'],
  ['11', '1', 'Mon', '1/4/27', '', 'Work period\n(1:1 Sam, Gus)', 'First email draft due', ''],
  ['', '2', 'Tues', '1/5/27', 'Chapel presentation (Ana)', '', 'Work Period\n(Bea, Cole)', ''],
  ['', '3', 'Wed', '1/6/27', 'Q2 Ends\nMid-semester reflection due\n\nChapel presentation (Dev)', 'Background Presentation: Sam', '', 'Mid-semester reflection due'],
  ['', '4', 'Thurs', '1/7/27', 'All 10th graders send an email (exact due date set by teacher)', 'Summer presentations 7, 8\nEli, Sam, Finn', 'Journal Club 1\n(Cole)', ''],
  ['', '', 'Fri', '1/8/27', 'NO SCHOOL', '', '', ''],
  ['', '5', 'Mon', '1/11/27', 'Terra posters due 3:30pm as pdfs in Google classroom', '', 'update presentation 3', ''],
];

describe('dated work in a spreadsheet', () => {
  it('takes only what is due or this student presents from a schedule of several sections', () => {
    expect(read(BANDS).sections).toBe(true);
    expect(list(BANDS)).toEqual([['Mid-semester reflection', '2027-01-06'], ['Background Presentation', '2027-01-06'], ['Summer presentations 7, 8', '2027-01-07'], ['Terra posters', '2027-01-11']]);
    expect(read(BANDS).work.at(-1)!.time).toBe('15:30');
  });
  it('knows the section from the class name, and leaves sections out when it can\'t tell', () => {
    const nobody = { names: ['Alex Other'], className: 'Research' };
    expect(list(BANDS, nobody)).toEqual([['Mid-semester reflection', '2027-01-06'], ['Terra posters', '2027-01-11']]);
    expect(list(BANDS, { ...nobody, className: 'Research (B Band)' })[0]).toEqual(['First email draft', '2027-01-04']);
  });
  it('reads a homework calendar by its columns, line breaks and commas in a cell included', () => {
    const rows = [['Week', 'Date', 'Class', 'Homework'], ['1', 'Mon 1/4', 'Intro, part 1', 'Read pp. 1-10, 12\nAnswer 1-4'], ['', 'Wed 1/6', 'Unit 1 Quiz', 'none'], ['2', 'Fri 1/8', 'Lab', 'Finish lab report']];
    expect(list(rows)).toEqual([['Read pp. 1-10, 12', '2027-01-04'], ['Answer 1-4', '2027-01-04'], ['Unit 1 Quiz', '2027-01-06'], ['Finish lab report', '2027-01-08']]);
    expect(list([['Date', 'HW (due next class)'], ['1/4', 'Read ch. 1'], ['1/6', 'Read ch. 2']])).toEqual([['Read ch. 1', '2027-01-06']]);
  });
  it('reads a list of assignments by due date, not the day it was assigned', () => {
    expect(list([['Assignment', 'Date assigned', 'Due date'], ['Essay 1', '1/4', '1/12'], ['Lab 2', '1/5', '1/14']])).toEqual([['Essay 1', '2027-01-12'], ['Lab 2', '2027-01-14']]);
  });
  it('never makes a name out of a raw row', () => {
    for (const rows of [BANDS, [['Notes'], ['Essay draft due', '1/12', 'typed, double-spaced']]]) for (const w of read(rows).work) expect(isRawRow(w.title), w.title).toBe(false);
  });
});

describe('rows added as work before', () => {
  const ex = (id: string, title: string, due: string, o: Partial<ExistingWork> = {}): ExistingWork => ({ id, sourceId: 'f:' + id, title, due, time: null, note: null, unit: null, edited: false, removed: false, fromThisDoc: true, ...o });
  it('go away, past ones too, even though far fewer items are found now', () => {
    const had = [ex('a', '2,Tues, ,Chapel presentation (Ana),,"Work Period', '2027-01-05'), ex('b', '5,Tues, ,,,update presentation 3', '2026-12-01'), ex('c', '6,Wed, ,"Chapel presentation', '2027-01-06', { edited: true }), ex('d', 'Read ch. 3, 4, and 5', '2027-01-06')];
    expect(planWork('f', [], had, [], today, 40).retire.map(r => r.id)).toEqual(['a', 'b']);
    expect(planWork('f', [], had, [], today, 40, true).retire.map(r => r.id)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('so do citations and history sentences', () => {
    const had = [ex('a', 'Author, Sam. A Natural History of Meals. New York', '2027-03-13'), ex('b', 'On , 1917, lawmakers passed the Espionage Act', '2027-06-15'), ex('c', 'Essay: Treaty of Paris, 1783', '2027-01-20')];
    expect(planWork('f', [], had, [], today, 9).retire.map(r => r.id)).toEqual(['a', 'b']);
  });
  it('are told apart from ordinary titles', () => {
    for (const t of ['Read pp. 1, 2, and 3', '1,000 word essay', 'Essay: "Beloved," part 2']) expect(isRawRow(t), t).toBe(false);
  });
});
