import { describe, expect, it } from 'vitest';
import { bioLetter, modeRecent, skillGrade, suggestSystem, SKILL_SYSTEMS, letterMid, type SkillScore } from '../../supabase/functions/_shared/core/skills';
import { DEFAULT_SCALE } from '../../supabase/functions/_shared/core/grades';

const s = (standard: string, level: string, date: string, title = 'Lab'): SkillScore => ({ id: standard + level + date, standard, level, title, date, assignmentId: null });

describe('Bio department rule', () => {
  it('letters from counts of 4s, 2s and 1s', () => {
    expect(bioLetter([4, 4, 4, 3])).toBe('A');
    expect(bioLetter([4, 4, 3, 3])).toBe('A-');
    expect(bioLetter([4, 3, 3, 2])).toBe('B+');
    expect(bioLetter([3, 2, 2, 3])).toBe('B');
    expect(bioLetter([2, 2, 2, 2])).toBe('B-');
    expect(bioLetter([4, 4, 4, 1])).toBe('C+');
    expect(bioLetter([1, 1, 3, 3])).toBe('C');
    expect(bioLetter([1, 1, 1, 1])).toBe('C-');
  });
  it('mode with ties going to the most recent score', () => {
    expect(modeRecent([{ v: 3, date: '2026-10-01' }, { v: 4, date: '2026-10-08' }])).toBe(4);
    expect(modeRecent([{ v: 3, date: '2026-10-01' }, { v: 3, date: '2026-10-03' }, { v: 4, date: '2026-10-08' }])).toBe(3);
  });
  it('grades a class and says what would raise it', () => {
    const r = skillGrade(SKILL_SYSTEMS.bio, [
      s('Collaboration', '4', '2026-10-01'), s('Collaboration', '4', '2026-11-01'),
      s('Problem Solving', '3', '2026-10-01'),
      s('Investigation', '2', '2026-10-05'), s('Investigation', '3', '2026-10-20'), s('Investigation', '2', '2026-11-10'),
      s('Data Analysis', '4', '2026-11-12'),
    ], DEFAULT_SCALE);
    expect(r.standards.map(x => x.level)).toEqual(['4', '3', '2', '4']);
    expect(r.letter).toBe('B+');
    expect(r.percent).toBe(letterMid('B+', DEFAULT_SCALE));
    expect(r.next).toMatch(/Investigation.*3.*A-/);
    expect(r.partial).toBe(false);
    expect(r.standards[2].scores[0].date).toBe('2026-11-10');   // newest first
  });
});

describe('World Language rule', () => {
  it('averages each skill, then the skills', () => {
    const r = skillGrade(SKILL_SYSTEMS.language, [s('Listening', 'Meeting', '2026-10-01'), s('Listening', 'Exceeding', '2026-10-09'), s('Writing', 'Approaches', '2026-10-02')], DEFAULT_SCALE);
    expect(r.standards[0].pct).toBe(93);
    expect(r.percent).toBe(86.5);
    expect(r.letter).toBe('B');
    expect(r.partial).toBe(true);
  });
});

describe('suggestSystem', () => {
  it('spots science and language classes', () => {
    expect(suggestSystem('Biology 10')).toBe('bio');
    expect(suggestSystem('AP Chemistry')).toBe('bio');
    expect(suggestSystem('Spanish II')).toBe('language');
    expect(suggestSystem('US History')).toBeNull();
  });
});
