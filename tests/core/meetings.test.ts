import { describe, expect, it } from 'vitest';
import { classStartOn, docTime, eventMatchesClass, syllabusDeadline, weeklyPattern, type CalEv } from '@core/meetings';

const TZ = 'America/New_York';
const ev = (title: string, start: string, mins = 45): CalEv => ({ title, starts_at: new Date(start).toISOString(), ends_at: new Date(+new Date(start) + mins * 6e4).toISOString() });
const usHist = { name: 'AT New York City in US History', nickname: 'US History' };

describe('which calendar events are a class', () => {
  it('matches the class by its name or nickname', () => {
    expect(eventMatchesClass('US History', usHist)).toBe(true);
    expect(eventMatchesClass('US History (P3)', { name: 'US History' })).toBe(true);
    expect(eventMatchesClass('Biology Lab', { name: 'Biology' })).toBe(true);
    expect(eventMatchesClass('AP Chemistry - Room 204', { name: 'AP Chemistry' })).toBe(true);
  });
  it("doesn't match clubs, other levels or unrelated events", () => {
    expect(eventMatchesClass('Spanish Club', { name: 'Spanish II' })).toBe(false);
    expect(eventMatchesClass('History Club', usHist)).toBe(false);
    expect(eventMatchesClass('Dentist', { name: 'Biology' })).toBe(false);
    expect(eventMatchesClass('II', { name: 'Spanish II' })).toBe(false);
    expect(eventMatchesClass(null, { name: 'Biology' })).toBe(false);
  });
});

describe('weekly class times from the calendar', () => {
  const weeks = [0, 7, 14].flatMap(w => {
    const d = (n: number) => `2026-11-${String(2 + w + n).padStart(2, '0')}`;
    return [ev('US History', `${d(0)}T09:00:00-05:00`), ev('US History', `${d(2)}T13:10:00-05:00`, 50), ev('US History', `${d(3)}T09:00:00-05:00`), ev('Soccer', `${d(1)}T16:00:00-05:00`, 90)];
  });
  it('finds the usual time on each weekday it meets', () => {
    expect(weeklyPattern(weeks, usHist, TZ)).toEqual([
      { weekday: 0, start: 540, end: 585 }, { weekday: 2, start: 790, end: 840 }, { weekday: 3, start: 540, end: 585 },
    ]);
  });
  it('ignores one-off times when there are weeks of data', () => {
    const odd = [...weeks, ev('US History', '2026-11-13T11:00:00-05:00')];   // a single Friday make-up
    expect(weeklyPattern(odd, usHist, TZ).some(m => m.weekday === 4)).toBe(false);
  });
  it('skips all-day and day-long events', () => {
    expect(weeklyPattern([{ title: 'US History', starts_at: null, ends_at: null, all_day: true }, ev('US History field trip', '2026-11-04T08:00:00-05:00', 480)], usHist, TZ)).toEqual([]);
  });
});

describe('when work from a syllabus is due', () => {
  const meetings = [{ weekday: 1, start: 9 * 60, end: 9 * 60 + 45 }];   // Tuesdays at 9
  it('uses the time the document gives', () => {
    expect(syllabusDeadline('2026-12-08', '23:59', TZ, usHist, [], meetings)).toEqual({ due_date: null, due_at: '2026-12-09T04:59:00.000Z', source: 'doc' });
  });
  it("otherwise the start of that day's class from the calendar", () => {
    const events = [ev('US History', '2026-12-08T10:15:00-05:00'), ev('US History', '2026-12-09T09:00:00-05:00')];
    expect(syllabusDeadline('2026-12-08', null, TZ, usHist, events, meetings)).toEqual({ due_date: null, due_at: '2026-12-08T15:15:00.000Z', source: 'class' });
  });
  it('otherwise the weekly class time for that weekday', () => {
    expect(classStartOn('2026-12-08', TZ, usHist, [], meetings)).toEqual({ at: '2026-12-08T14:00:00.000Z', from: 'weekly' });
  });
  it("says it doesn't know when the class doesn't meet that day", () => {
    expect(syllabusDeadline('2026-12-10', null, TZ, usHist, [], meetings)).toEqual({ due_date: '2026-12-10', due_at: null, source: 'unknown' });
  });
  it('keeps the local time across daylight saving', () => {
    expect(classStartOn('2027-03-16', TZ, usHist, [], meetings)?.at).toBe('2027-03-16T13:00:00.000Z');   // EDT
  });
  it('reads document times safely', () => {
    expect(docTime(9, 0)).toBe('09:00'); expect(docTime(15, 30)).toBe('15:30'); expect(docTime(8, null)).toBe('08:00');
    expect(docTime(null, null)).toBeNull(); expect(docTime(24, 0)).toBeNull(); expect(docTime(9, 75)).toBeNull(); expect(docTime('x', 0)).toBeNull();
  });
});
