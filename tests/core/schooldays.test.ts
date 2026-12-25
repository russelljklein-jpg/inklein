import { describe, expect, it } from 'vitest';
import { countSchoolDays, datesOnDays, datesOnWeekdays, dayLabelOf, movedDates, repeatable, schoolDaysFrom, schoolYearEnd } from '@core/schooldays';

const ev = (starts_on: string, title: string, calendar_id = 'school') => ({ calendar_id, title, all_day: true, starts_on });

describe('day labels', () => {
  it('reads the number, and nothing that only starts like a label', () => {
    expect(dayLabelOf('Day 3')).toEqual({ n: 3, off: false, extra: false });
    expect(dayLabelOf('Day 7 (Day before Holiday (half day only advisories))')).toEqual({ n: 7, off: true, extra: true });
    expect(dayLabelOf('Day 2 - late start')).toEqual({ n: 2, off: false, extra: true });
    for (const t of ['Day 1 of camp', 'Day 100', 'Snow day', 'Daylight saving', null]) expect(dayLabelOf(t)).toBeNull();
  });
  it('finds the schedule in the calendar, skipping days off', () => {
    const s = schoolDaysFrom([ev('2026-12-08', 'Day 1'), ev('2026-12-09', 'Day 2'), ev('2026-12-10', 'Day 3'), ev('2026-12-14', 'Day 4'), ev('2026-12-15', 'Day 5'),
      ev('2026-12-16', 'Day 6'), ev('2026-12-17', 'Day 7'), ev('2026-12-18', 'Day 7 (half day)'), ev('2027-01-04', 'Day 1')])!;
    expect(s.length).toBe(7);
    expect(s.days['2026-12-14']).toBe(4);
    expect(datesOnDays(repeatable(s), [1, 7], '2026-12-01', null)).toEqual(['2026-12-08', '2026-12-17', '2027-01-04']);
  });
  it('a two-day conference is not a schedule', () => {
    expect(schoolDaysFrom([ev('2026-12-08', 'Day 1'), ev('2026-12-09', 'Day 2')])).toBeNull();
  });
});

describe('a schedule typed in', () => {
  it('counts over weekdays and days off, both ways', () => {
    const s = countSchoolDays({ length: 7, on: '2026-12-08', day: 1, off: [['2026-12-11', '2026-12-11']] }, '2026-12-03', '2026-12-18');
    expect(s.days).toEqual({ '2026-12-03': 5, '2026-12-04': 6, '2026-12-07': 7, '2026-12-08': 1, '2026-12-09': 2, '2026-12-10': 3, '2026-12-14': 4, '2026-12-15': 5, '2026-12-16': 6, '2026-12-17': 7, '2026-12-18': 1 });
  });
  it('knows when the school year ends', () => {
    expect([schoolYearEnd('2026-12-25'), schoolYearEnd('2027-02-01'), schoolYearEnd('2027-07-01')]).toEqual(['2027-06-30', '2027-06-30', '2028-06-30']);
  });
});

describe('repeating', () => {
  it('weekly, every other week, from the day it starts', () => {
    expect(datesOnWeekdays([1, 3], 2, '2026-12-08', '2026-12-31')).toEqual(['2026-12-09', '2026-12-21', '2026-12-23']);
  });
  it('every other or every third cycle, counted from the first one it lands on', () => {
    // Three-day cycles over weekdays, with a week off in the middle.
    const s = countSchoolDays({ length: 3, on: '2027-01-04', day: 1, off: [['2027-01-11', '2027-01-15']] }, '2027-01-04', '2027-02-05').days;
    const twos = ['2027-01-05', '2027-01-08', '2027-01-20', '2027-01-25', '2027-01-28', '2027-02-02', '2027-02-05'];
    expect(datesOnDays(s, [2], '2027-01-04', null)).toEqual(twos);
    expect(datesOnDays(s, [2], '2027-01-04', null, { n: 2, from: '2027-01-04' })).toEqual([twos[0], twos[2], twos[4], twos[6]]);
    expect(datesOnDays(s, [2], '2027-01-06', null, { n: 3, from: '2027-01-06' })).toEqual([twos[1], twos[4]]);
  });
  it('the same number two days running is still one cycle', () => {
    const s = { '2027-01-04': 1, '2027-01-05': 2, '2027-01-06': 2, '2027-01-07': 1, '2027-01-08': 2, '2027-01-11': 1 };
    expect(datesOnDays(s, [1], '2027-01-04', null, { n: 2, from: '2027-01-04' })).toEqual(['2027-01-04', '2027-01-11']);
  });
  it('a snow day keeps every other cycle on the same cycles', () => {
    const t = { length: 3, on: '2027-01-04', day: 1 }, every = { n: 2, from: '2027-01-04' };
    const before = countSchoolDays({ ...t, off: [] }, '2027-01-04', '2027-01-22').days, after = countSchoolDays({ ...t, off: [['2027-01-07', '2027-01-07']] }, '2027-01-04', '2027-01-22').days;
    expect(datesOnDays(before, [1], '2027-01-05', null, every)).toEqual(['2027-01-12', '2027-01-20']);
    expect(movedDates(before, after, [1], '2027-01-05', null, every)).toEqual({ leave: ['2027-01-12', '2027-01-20'], join: ['2027-01-13', '2027-01-21'] });
  });
  it('a snow day pushes everything after it back, and leaves dates past the known ones alone', () => {
    const before = { '2027-01-04': 1, '2027-01-05': 2, '2027-01-06': 3, '2027-01-07': 1, '2027-02-01': 2 };
    const after = { '2027-01-04': 1, '2027-01-06': 2, '2027-01-07': 3 };
    expect(movedDates(before, after, [2], '2027-01-01', null)).toEqual({ leave: ['2027-01-05'], join: ['2027-01-06'] });
  });
});
