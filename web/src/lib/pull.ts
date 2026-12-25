/** Pull your grade: what the next work has to score for the class to reach the grade you drag the line to. */
import { itemWorth, type Item } from '@core/grades';
import type { SkillScore } from '@core/skills';
import { courseGrades, itemsInPeriod, simulateGrade, simulateSkills, today, whatIfPeriods } from './derive';

/** One score the next work could get, and the grade it would give. */
export interface Step { score: string; percent: number; letter: string | null }
export interface Pull {
  /** The work to try: each thing not graded yet, or all of it together. */
  options: { id: string; label: string }[];
  first: string;
  /** The grading period the grade is for, when the class has them. */
  name: string | null;
  steps: (id: string) => Step[];
}

const NEXT = 'next', ALL = 'all', THREE = 'three';

/** Null when the grade can't be worked out from scores: typed in by hand, or set by the teacher's gradebook. */
export function pullOf(courseId: string): Pull | null {
  const g = courseGrades.value.get(courseId);
  if (!g || g.engine.method === 'manual' && !g.skills || g.shown.percent == null) return null;
  const key = whatIfPeriods(g)?.current ?? g.tree?.focus ?? null;
  if (g.skills) {
    const { system } = g.skills, own = simulateSkills(courseId, [], key);
    if (own?.main.percent == null || Math.abs(own.main.percent - g.shown.percent) > 0.5) return null;
    const levels = [...system.levels].filter(l => l.pct > 0).sort((a, b) => a.pct - b.pct);
    return {
      options: [{ id: NEXT, label: 'every skill of the next assessment' }, { id: THREE, label: 'every skill of the next 3 assessments' }], first: NEXT, name: own.main.name,
      steps: id => rising(levels.map(l => {
        const extra: SkillScore[] = Array.from({ length: id === THREE ? 3 : 1 }, (_, i) => system.standards.map(standard => ({ id: `pull-${i}-${standard}`, standard, level: l.label, title: 'Next assessment', date: today.value, assignmentId: null }))).flat();
        const m = simulateSkills(courseId, extra, key)!.main;
        return { score: l.label, percent: m.percent, letter: m.letter };
      })),
    };
  }
  const pending = itemsInPeriod(g, key, true).filter(i => i.state === 'ungraded' && (i.possible ?? 0) > 0).sort((a, b) => (a.date ?? '9').localeCompare(b.date ?? '9'));
  const cats = g.engine.categories.filter(c => !c.isExtraCredit), main = cats.find(c => /test|summative|major/i.test(c.name)) ?? cats[0];
  // A class that hasn't said how it's graded counts points until it does.
  const policy = g.engine.method === 'unset' ? { ...g.engine, method: 'points' as const } : g.engine, worth = new Map(pending.map(i => [i.id, itemWorth(policy, g.items, i.id) ?? 0]));
  const options = pending.length ? [...pending.map(i => ({ id: i.id, label: i.title })), ...(pending.length > 1 ? [{ id: ALL, label: `all ${pending.length} coming up` }] : [])] : [{ id: NEXT, label: main ? `a 100-point one in ${main.name}` : 'a 100-point assignment' }];
  return {
    options, name: g.tree || key ? simulateGrade(g, g.items, [], key).main.name : null,
    // The work that can move the grade the most; the soonest when they all count the same.
    first: pending.length ? pending.reduce((a, b) => (worth.get(b.id)! > worth.get(a.id)! + 1e-9 ? b : a)).id : NEXT,
    steps: id => {
      const tried = new Set(id === ALL ? pending.map(i => i.id) : [id]);
      return rising(Array.from({ length: 101 }, (_, s) => {
        const items: Item[] = id === NEXT
          ? [...g.items, { id: NEXT, title: 'Next', categoryId: main?.id ?? null, date: today.value, state: 'graded', earned: s, possible: 100, hypothetical: true }]
          : g.items.map(i => (tried.has(i.id) ? { ...i, state: 'graded' as const, earned: (i.possible! * s) / 100, hypothetical: true } : i));
        const m = simulateGrade(g, items, [...tried], key).main;
        return { score: `${s}%`, percent: m.percent, letter: m.letter };
      }));
    },
  };
}

const rising = (all: { score: string; percent: number | null; letter: string | null }[]) => all.filter((s): s is Step => s.percent != null);

/** The lowest score that reaches a grade, or the best one there is. Null when there's nothing to try. */
export function stepFor(steps: Step[], target: number): Step | null {
  return steps.find(s => s.percent >= target - 1e-6) ?? steps[steps.length - 1] ?? null;
}
