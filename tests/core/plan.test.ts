import { describe, expect, it } from 'vitest';
import { localDate, zonedTime, weekStart, weekDays, dueDay, addDays } from '../../supabase/functions/_shared/core/dates';
import { guessKind, guessImportance, estimateMinutes, findDuplicate, similarity } from '../../supabase/functions/_shared/core/work';
import { suggestSessions, balanceWeek, weekLoad, workDay, spreadWork, DEFAULT_PREFS, type WeekItem } from '../../supabase/functions/_shared/core/plan';

const tz = 'America/New_York';

describe('dates in the student\'s time zone', () => {
  it('puts an 11:59 PM deadline on the right day', () => {
    // Classroom stores 11:59 PM Eastern on Dec 3 as 04:59 UTC on Dec 4.
    expect(localDate('2026-12-04T04:59:00Z', tz)).toBe('2026-12-03');
    expect(dueDay({ due_at: '2026-12-04T04:59:00Z' }, tz)).toBe('2026-12-03');
    expect(dueDay({ due_date: '2026-12-05' }, tz)).toBe('2026-12-05');
  });
  it('converts wall-clock times across daylight saving', () => {
    expect(zonedTime('2026-07-01', 9 * 60, tz).toISOString()).toBe('2026-07-01T13:00:00.000Z');   // EDT
    expect(zonedTime('2026-12-01', 9 * 60, tz).toISOString()).toBe('2026-12-01T14:00:00.000Z');   // EST
    expect(zonedTime('2026-11-01', 12 * 60, tz).toISOString()).toBe('2026-11-01T17:00:00.000Z'); // the day DST ends
  });
  it('weeks run Monday to Sunday', () => {
    expect(weekStart('2026-12-06')).toBe('2026-11-30');   // Sunday → that week's Monday
    expect(weekDays('2026-12-02')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('suggestions about work', () => {
  it('reads the kind of work from the title', () => {
    expect(guessKind('Unit 4 Test').kind).toBe('test');
    expect(guessKind('Read ch. 5').kind).toBe('reading');
    expect(guessKind('Learning Check 2').kind).toBe('quiz');
    expect(guessKind('Protest poster').kind).toBe('project');   // "poster", not "test"
    expect(guessKind('Contest entry').kind).toBe('assignment');
  });
  it('explains importance', () => {
    expect(guessImportance({ title: 'Final exam', kind: 'test' })).toEqual({ value: 'critical', reason: 'Finals, midterms and exams weigh heavily.' });
    expect(guessImportance({ title: 'Worksheet', kind: 'assignment' }).value).toBe('normal');
  });
  it('estimates from typical times, then from the student\'s own history', () => {
    expect(estimateMinutes({ title: 'Lab write-up', courseId: 'bio', kind: 'lab' }).minutes).toBe(60);
    const past = [
      { title: 'Spanish vocab set 1', courseId: 'sp', kind: 'assignment' as const, estMinutes: 40, actualMinutes: 20 },
      { title: 'Spanish vocab set 2', courseId: 'sp', kind: 'assignment' as const, estMinutes: 40, actualMinutes: 25 },
    ];
    const e = estimateMinutes({ title: 'Spanish vocab set 3', courseId: 'sp', kind: 'assignment' }, past);
    expect(e).toMatchObject({ minutes: 25, confidence: 'high' });   // median of 20, 25 = 22.5 → nearest 5
    expect(e.reason).toMatch(/Similar work in this class/);
  });
  it('finds duplicates from Classroom and a syllabus', () => {
    const existing = [{ id: 'c1', title: 'Chapter 5 Reading Questions', courseId: 'h', dueDay: '2026-12-03' }];
    expect(findDuplicate({ title: 'Ch 5 reading questions', courseId: 'h', dueDay: '2026-12-04' }, existing)?.match.id).toBe('c1');
    expect(findDuplicate({ title: 'Chapter 5 Reading Questions', courseId: 'h', dueDay: '2026-12-20' }, existing)).toBeNull();
    expect(findDuplicate({ title: 'Chapter 5 Reading Questions', courseId: 'other', dueDay: '2026-12-03' }, existing)).toBeNull();
    expect(similarity('Unit 2 Test', 'Unit 3 Test')).toBe(1);   // numbers are ignored, so dates decide
  });
});

describe('suggested work times', () => {
  const prefs = { ...DEFAULT_PREFS, tz };
  const now = +new Date('2026-11-30T17:00:00Z');   // Mon 12:00 PM Eastern
  it('fits work before the deadline, around busy time, spread across days', () => {
    const due = +new Date('2026-12-03T04:59:00Z');   // Wed 11:59 PM
    const busy = [{ start: +new Date('2026-11-30T20:30:00Z'), end: +new Date('2026-11-30T23:00:00Z') }]; // Mon 3:30-6 PM
    const r = suggestSessions([{ id: 'a', title: 'Essay', dueMs: due, minutes: 150, importance: 'high' }], busy, prefs, now);
    expect(r.unplaced).toEqual([]);
    expect(r.sessions.reduce((s, x) => s + (x.end - x.start) / 6e4, 0)).toBe(150);
    for (const s of r.sessions) {
      expect(s.end).toBeLessThanOrEqual(due);
      expect(s.end - s.start).toBeLessThanOrEqual(90 * 6e4);
      expect(s.start >= busy[0].end || s.end <= busy[0].start).toBe(true);
    }
    expect(new Set(r.sessions.map(s => localDate(s.start, tz))).size).toBeGreaterThan(1);
  });
  it('finishes test prep the day before', () => {
    const due = +new Date('2026-12-02T14:00:00Z');   // Wed 9 AM
    const r = suggestSessions([{ id: 't', title: 'Bio test', dueMs: due, minutes: 60, importance: 'high', kind: 'test' }], [], prefs, now);
    expect(r.sessions.every(s => localDate(s.start, tz) <= '2026-12-01')).toBe(true);
  });
  it('says so when work won\'t fit', () => {
    const due = +new Date('2026-11-30T23:00:00Z');   // today 6 PM
    const r = suggestSessions([{ id: 'x', title: 'Big project', dueMs: due, minutes: 600, importance: 'high' }], [], prefs, now);
    expect(r.unplaced[0].taskId).toBe('x');
  });
});

describe('balance my week', () => {
  const days = weekDays('2026-11-30'), today = '2026-11-30';
  const it_ = (id: string, dueDay: string, minutes: number, more: Partial<WeekItem> = {}): WeekItem => ({ id, title: id, dueDay, plannedOn: null, minutes, importance: 'normal', done: false, ...more });
  it('expects work the evening before it\'s due unless planned', () => {
    expect(workDay(it_('a', '2026-12-03', 30), today)).toBe('2026-12-02');
    expect(workDay(it_('b', '2026-12-03', 30, { plannedOn: '2026-12-01' }), today)).toBe('2026-12-01');
    expect(workDay(it_('c', '2026-11-30', 30), today)).toBe('2026-11-30');
  });
  it('expects work on the day it sits on, when the student\'s setting gives one', () => {
    expect(workDay(it_('a', '2026-12-03', 30, { sitsOn: '2026-12-03' }), today)).toBe('2026-12-03');
    expect(workDay(it_('b', '2026-12-03', 30, { sitsOn: '2026-12-03', plannedOn: '2026-12-01' }), today)).toBe('2026-12-01');
    expect(workDay(it_('c', '2026-11-28', 30, { sitsOn: '2026-11-28' }), today)).toBe(today);
  });
  it('moves work off an overloaded day to a lighter day before the deadline, and never past it', () => {
    const items = [it_('essay', '2026-12-04', 120), it_('lab', '2026-12-04', 60), it_('reading', '2026-12-04', 45)];  // all land Thursday: 225 > 180
    const r = balanceWeek(items, days, today, DEFAULT_PREFS);
    expect(r.load.find(d => d.day === '2026-12-03')!.level).toBe('heavy');
    expect(r.moves.length).toBeGreaterThan(0);
    for (const m of r.moves) { expect(m.to < '2026-12-04').toBe(true); expect(m.to >= today).toBe(true); expect(m.reason).toMatch(/limit/); }
    expect(r.after.find(d => d.day === '2026-12-03')!.minutes).toBeLessThanOrEqual(180);
    expect(items.every(i => i.plannedOn === null)).toBe(true);   // nothing changed until the student accepts
  });
  it('moves the student\'s own placements last', () => {
    const items = [it_('mine', '2026-12-04', 120, { plannedOn: '2026-12-03', studentPlanned: true }), it_('auto', '2026-12-04', 100)];
    const r = balanceWeek(items, days, today, DEFAULT_PREFS);
    expect(r.moves[0].itemId).toBe('auto');
    expect(weekLoad(items, days, today, DEFAULT_PREFS).find(d => d.day === '2026-12-03')!.minutes).toBe(220);
  });
});

describe('spreadWork', () => {
  const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
  const w = (id: string, dueDay: string, minutes: number, more = {}) => ({ id, title: id, dueDay, plannedOn: null, minutes, importance: 'normal' as const, done: false, ...more });
  it('moves work off the fullest day to a lighter day before it is due', () => {
    // All three sit on Thursday (due Friday). Mon is past, so Tue/Wed can take some.
    const r = spreadWork([w('a', '2026-12-04', 60), w('b', '2026-12-04', 60), w('c', '2026-12-04', 60)], days, '2026-12-01');
    expect(r.before.find(d => d.day === '2026-12-03')!.minutes).toBe(180);
    expect(r.after.filter(d => d.day >= '2026-12-01').map(d => d.minutes)).toEqual([60, 60, 60, 0]);
    expect(r.moves).toHaveLength(2);
  });
  it('never past the due date and never something you placed', () => {
    const r = spreadWork([w('a', '2026-12-02', 90), w('b', '2026-12-02', 90, { plannedOn: '2026-12-01', studentPlanned: true })], days, '2026-12-01');
    // a sits on Tue (day before Wed due); b is yours on Tue. a may only go to Wed (its due day).
    expect(r.moves.map(m => [m.itemId, m.to])).toEqual([['a', '2026-12-02']]);
  });
});
