import { describe, expect, it } from 'vitest';
import { gpaOverYears, gradeIn, gradYears, guessGradYear, schoolYearEnd } from '../../web/src/lib/gradyear';

const END = 2027;
const guess = (names: string[], emails: string[] = [], docs: string[] = []) => guessGradYear({ emails, docs, classes: names.map(name => ({ name })) }, END);

describe('guessing the graduation year', () => {
  it.each([
    [['English 10', 'Spanish 3'], 2029],
    [['10th Grade Advisory'], 2029],
    [['Class of 2028', 'English 10'], 2028],
    [["Class of '30"], 2030],
    [['Junior Seminar'], 2028],
    [['Algebra 2 2025-26', 'Precalculus', 'African-American Lit'], 2028],
    [['English 9 2025-26'], 2029],
    [['AP Calculus AB'], 2027],
    [['Biology', 'Geometry'], 2030],
  ] as [string[], number][])('%j', (names, year) => expect(guess(names)).toBe(year));

  it.each([[['Spanish 10']], [['Algebra Period 9']], [['PE 9/10']], [['Health 9-10']], [['Studio Art', 'NYC']], [[]]])('says nothing from %j', names => expect(guess(names)).toBe(null));

  it('reads the year in a school email, not in a personal one', () => {
    expect(guess(['English 10'], ['asmith28@school.org'])).toBe(2028);
    expect(guess([], ['2029asmith@school.org'])).toBe(2029);
    expect(guess([], ['asmith28@gmail.com'])).toBe(null);
    expect(guess([], ['asmith07@school.org'])).toBe(null);
  });
  it('uses class documents before the usual order of classes', () => expect(guess(['Biology'], [], ['Grade 10 Course Expectations'])).toBe(2029));
  it('leaves out an archived class with no year of its own', () => expect(guessGradYear({ emails: [], classes: [{ name: 'English 9', archived: true }] }, END)).toBe(null));
});

describe('the years to choose from', () => {
  it('starts at this year\'s seniors', () => {
    expect(schoolYearEnd(+new Date(2026, 11, 25))).toBe(2027);
    expect(schoolYearEnd(+new Date(2027, 4, 1))).toBe(2027);
    const y = gradYears(END);
    expect(y[0]).toEqual({ year: 2027, label: '2027 (Senior)' });
    expect(y.map(x => x.year)).toEqual([2027, 2028, 2029, 2030, 2031, 2032, 2033]);
    expect(y[4].label).toBe('2031 (8th grade)');
  });
  it('keeps a saved year outside the range', () => expect(gradYears(END, 2025)[0]).toEqual({ year: 2025, label: '2025' }));
});

describe('GPA across high school', () => {
  const cur = { value: 3.6, classes: 6 };
  it('has no cumulative GPA until a past year is added', () => {
    const g = gpaOverYears(cur, [], gradeIn(2028, END))!;
    expect(g.current).toEqual({ label: 'Junior', value: 3.6, classes: 6 });
    expect(g.cumulative).toBe(null);
    expect(g.missing).toEqual(['Freshman', 'Sophomore']);
  });
  it('says how many years it covers until all are in', () => {
    expect(gpaOverYears(cur, [{ label: 'Freshman', gpa: 3.2 }], 11)!.cumulative).toEqual({ value: 3.4, note: '2 years so far' });
    expect(gpaOverYears(cur, [{ label: 'Sophomore', gpa: 3.4 }, { label: 'Freshman', gpa: 3.2 }], 11)!.cumulative).toEqual({ value: 3.4, note: 'all of high school' });
  });
  it('asks a freshman for nothing', () => expect(gpaOverYears(cur, [], 9)).toMatchObject({ cumulative: null, missing: [] }));
  it('doesn\'t count this year twice', () => expect(gpaOverYears(cur, [{ label: 'Junior', gpa: 2 }], 11)!.years).toHaveLength(1));
});
