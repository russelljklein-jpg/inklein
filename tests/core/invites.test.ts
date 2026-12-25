import { describe, expect, it } from 'vitest';
import { invitesFrom, readEmails, type InviteRow } from '@core/invites';

const TZ = 'America/New_York';
const row = (id: string, at: string, more: Partial<InviteRow> = {}): InviteRow => ({ id, title: 'Study group', starts_at: at, ends_at: new Date(+new Date(at) + 45 * 6e4).toISOString(), guests: ['a@x.edu'], recurrence_id: 'S', recurrence_rule: { weekdays: [1], interval_weeks: 2, tz: TZ }, ...more });

it('reads emails out of whatever was pasted', () => {
  expect(readEmails('Sam <Sam@x.edu>, lee@y.org;sam@x.edu')).toEqual({ emails: ['sam@x.edu', 'lee@y.org'], rest: '' });
  expect(readEmails(' sam@x ')).toEqual({ emails: [], rest: 'sam@x' });
});

describe('one Google event per series', () => {
  it('every other week, across daylight saving, with a deleted date left out', () => {
    // Mondays 4 PM: Mar 1 (EST), Mar 15 (EDT), Mar 29 deleted, Apr 12
    const [i, ...more] = invitesFrom([row('1', '2027-03-01T21:00:00Z'), row('2', '2027-03-15T20:00:00Z'), row('4', '2027-04-12T20:00:00Z')], TZ);
    expect(more).toEqual([]);
    expect(i).toMatchObject({ key: 'S', start: '2027-03-01T21:00:00.000Z', last: '2027-04-12T20:45:00.000Z' });
    expect(i.recurrence).toEqual(['RRULE:FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=MO;UNTIL=20270412T200000Z', `EXDATE;TZID=${TZ}:20270329T160000`]);
  });
  it('a date dragged to another time goes out on its own', () => {
    const out = invitesFrom([row('1', '2027-01-04T21:00:00Z'), row('2', '2027-01-18T22:00:00Z'), row('3', '2027-02-01T21:00:00Z')], TZ);
    expect(out.map(i => i.key)).toEqual(['2', 'S']);
    expect(out[1].recurrence[1]).toBe(`EXDATE;TZID=${TZ}:20270118T160000`);
  });
  it('the 7-day schedule lists its dates', () => {
    const rule = { weekdays: [], interval_weeks: 1, cycle_days: [3], tz: TZ };
    const [i] = invitesFrom([row('1', '2027-01-06T15:00:00Z', { recurrence_rule: rule }), row('2', '2027-01-15T15:00:00Z', { recurrence_rule: rule })], TZ);
    expect(i.recurrence).toEqual(['RDATE:20270115T150000Z']);
  });
});
