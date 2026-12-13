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

import { levelFromPoints, standardFor } from '../../supabase/functions/_shared/core/skills';

describe('Bio work graded out of 4 in Classroom', () => {
  const bio = SKILL_SYSTEMS.bio, lang = SKILL_SYSTEMS.language;
  it('reads a score out of 4 as a level, and nothing else', () => {
    expect([[4, 4], [3, 4], [3.5, 4], [2.4, 4], [0, 4]].map(([e, p]) => levelFromPoints(bio, e, p))).toEqual(['4', '3', '4', '2', '1']);
    expect(levelFromPoints(bio, 88, 100)).toBeNull();
    expect(levelFromPoints(bio, null, 4)).toBeNull();
    expect(levelFromPoints(lang, 7, 9)).toBe('ME');
    expect([levelFromPoints(lang, 46, 50), levelFromPoints(lang, 10, 10), levelFromPoints(lang, 3, 4)]).toEqual(['ME', 'EE+', 'DS+']);   // any score is a level, never points
  });
  it('knows the standard from the category, the title, or what the work is', () => {
    expect(standardFor(bio, { title: 'Lab 3', category: 'Data Analysis' })).toBe('Data Analysis');
    expect(standardFor(bio, { title: 'Enzymes lab: Problem Solving' })).toBe('Problem Solving');
    expect(standardFor(bio, { title: 'Graphing photosynthesis rates' })).toBe('Data Analysis');
    expect(standardFor(bio, { title: 'Owl pellet dissection' })).toBe('Investigation');
    expect(standardFor(bio, { title: 'Group poster check-in' })).toBe('Collaboration');
    expect(standardFor(bio, { title: 'Unit 2 Quiz' })).toBe('Problem Solving');
    expect(standardFor(bio, { title: 'Cell membranes' })).toBeNull();
    expect(standardFor(lang, { title: 'Oral presentation: mi familia' })).toBe('Speaking');
  });
});

import { bioCode, levelFromCode, levelName, numberedStandards, standardsFor } from '../../supabase/functions/_shared/core/skills';

describe('Bio standards from the numbers in a title', () => {
  const bio = SKILL_SYSTEMS.bio, lang = SKILL_SYSTEMS.language;
  it('reads 1.x to 4.x as the four skills, every one a title names', () => {
    expect(standardsFor(bio, { title: 'Microscope Lab- Classifying Cells [3.4, 4.3]' })).toEqual(['Investigation', 'Data Analysis']);
    expect(standardsFor(bio, { title: 'Classification Project (1.1, 4.2)' })).toEqual(['Collaboration', 'Data Analysis']);
    expect(standardsFor(bio, { title: 'Individual Model and Explanation [2.1]' })).toEqual(['Problem Solving']);
    expect(standardsFor(bio, { title: 'Presentation Reflection 1.4' })).toEqual(['Collaboration']);
    expect(standardsFor(bio, { title: 'Learning Check (Cycle 7): Group Presentations, 1.1' })).toEqual(['Collaboration']);
    expect(standardsFor(bio, { title: 'Planning for Microscope Lab [2.2]' })).toEqual(['Problem Solving']);
    expect(standardsFor(bio, { title: 'CER: Skill 4' })).toEqual(['Data Analysis']);
  });
  it('a number that is a unit, chapter, version or date is not a standard', () => {
    expect(numberedStandards(bio, 'Unit 1.2 review')).toEqual([]);
    expect(numberedStandards(bio, 'Ch. 3.1 reading')).toEqual([]);
    expect(numberedStandards(bio, 'Lab 2.1')).toEqual([]);
    expect(numberedStandards(bio, 'Notes v1.2')).toEqual([]);
    expect(numberedStandards(bio, 'Section 10.2.1 and 12.1')).toEqual([]);
    expect(numberedStandards(bio, 'Pages 2.15')).toEqual([]);
    expect(numberedStandards(bio, 'Cycle 8 Learning Check Topics & Rubric')).toEqual([]);
    expect(numberedStandards(lang, 'Tarea 2.1')).toEqual([]);
  });
  it('falls back to words when there are no numbers', () => {
    expect(standardsFor(bio, { title: 'Problems with Linneaus\' Model' })).toEqual(['Problem Solving']);
    expect(standardsFor(bio, { title: 'Cell membranes' })).toEqual([]);
  });
  it('codes and names for the levels', () => {
    expect(['ME', 'EE (4)', 'ae', 'DS', 'meets', 'XX'].map(bioCode)).toEqual([3, 4, 2, 1, 3, null]);
    expect(levelName(bio, '3')).toBe('3, Meets');
    expect(levelName(lang, 'ME')).toBe('ME, Meets');
    expect(levelName(lang, 'Meeting')).toBe('ME, Meets');   // the old wording still reads
    // World Language as teachers write it: codes with pluses, or the words.
    expect(['EE+', 'ee', 'ME', 'AE+', 'AE +', 'DS+', 'IE', 'Meets', 'Approaches+', 'Insufficient Evidence', '90', 'XX'].map(t => levelFromCode(lang, t)?.label ?? null))
      .toEqual(['EE+', 'EE', 'ME', 'AE+', 'AE+', 'DS+', 'IE', 'ME', 'AE+', 'IE', null, null]);
    expect(levelFromCode(bio, 'ME')?.label).toBe('3');
  });
});

describe('World Language work, in Spanish and out of 100', () => {
  const lang = SKILL_SYSTEMS.language;
  it('the skill from Spanish titles', () => {
    expect(standardFor(lang, { title: 'Escritura: ¿De qué manera puede beneficiarse una persona del estudio de la literatura?' })).toBe('Writing');
    expect(standardFor(lang, { title: 'Un día de estos - escribir narración en el pasado' })).toBe('Writing');
    expect(standardFor(lang, { title: 'Entregar vídeo de la conversación aquí' })).toBe('Speaking');
    expect(standardFor(lang, { title: 'Actividad de comprensión auditiva' })).toBe('Listening');
    expect(standardFor(lang, { title: 'Preguntas de comprensión - Un día de estos' })).toBe('Reading');
    expect(standardFor(lang, { title: 'Interpretar un pasaje' })).toBe('Reading');
  });
  it('a grade out of 100 is the level it converts from', () => {
    expect([100, 96, 90, 86, 80, 76, 70, 55, 0, 93].map(n => levelFromPoints(lang, n, 100))).toEqual(['EE+', 'EE', 'ME', 'AE+', 'AE', 'DS+', 'DS', 'IE', 'NTI', 'ME']);
  });
});

describe('a Bio multi-mode (a tie for most common)', () => {
  const bio = SKILL_SYSTEMS.bio;
  const sc = (standard: string, levels: string[]) => levels.map((level, i) => ({ id: standard + i, standard, level, title: 'w' + i, date: null, assignmentId: null, order: i }));
  const scale = [{ letter: 'A', min: 93 }, { letter: 'A-', min: 90 }, { letter: 'B+', min: 87 }, { letter: 'B', min: 83 }, { letter: 'B-', min: 80 }, { letter: 'C+', min: 77 }, { letter: 'C', min: 73 }];
  it('never picks for the teacher: both levels, the lower counted, a labeled estimate from the last three', () => {
    const up = skillGrade(bio, [...sc('Collaboration', ['4', '4', '4']), ...sc('Problem Solving', ['3', '3', '4', '4']), ...sc('Investigation', ['4']), ...sc('Data Analysis', ['3'])], scale as never);
    const ps = up.standards.find(s => s.name === 'Problem Solving')!;
    expect([ps.level, ps.tie, ps.estimate?.level]).toEqual(['3', ['3', '4'], '4']);
    expect(ps.estimate!.why).toBe('your last 3 scores went up (3, 4, 4)');
    expect([up.letter, up.letters, up.estimated?.letter]).toEqual(['A-', ['A', 'A-'], 'A']);
    expect(up.explanation.join(' ')).toMatch(/multi-mode.*guess, not a grade.*A- or A\. Inklein counts A- until it's decided; if the estimate holds, A/);
    const down = skillGrade(bio, sc('Problem Solving', ['4', '4', '3', '3']), scale as never).standards.find(s => s.name === 'Problem Solving')!;
    expect([down.level, down.estimate?.level]).toEqual(['3', '3']);
    const flat = skillGrade(bio, sc('Problem Solving', ['4', '3', '3', '4', '3', '4']), scale as never).standards.find(s => s.name === 'Problem Solving')!;
    expect([flat.tie, flat.estimate]).toEqual([['3', '4'], null]);
  });
  it('the gradebook\'s own number for a tied standard is the estimate, and the tie still shows', () => {
    const r = skillGrade(bio, sc('Problem Solving', ['4', '4', '3', '3']), [] as never, { levels: { 'Problem Solving': '4' }, letter: null, from: 'the gradebook' });
    const ps = r.standards.find(s => s.name === 'Problem Solving')!;
    expect([ps.level, ps.tie, ps.estimate?.level]).toEqual(['3', ['3', '4'], '4']);
    expect(ps.estimate!.why).toContain('the gradebook shows 4 right now');
  });
});
