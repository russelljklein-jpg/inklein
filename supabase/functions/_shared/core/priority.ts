/**
 * How much an assignment matters right now, and how full a day is. Both come with words a student
 * would use ("High", "Busy") and the reasons behind them, so nothing is a bare number.
 */
import { daysBetween, localDate } from './dates.ts';
import type { Importance, Kind } from './work.ts';

export interface PriorityInput {
  dueMs: number | null;
  /** Past its deadline and not done. */
  overdue: boolean;
  /** Marked missing by the teacher. */
  missing: boolean;
  kind: Kind;
  importance: Importance | null;
  /** Share of the class grade, 0-1. */
  worth: number | null;
  minutes: number | null;
}

export type Tier = 'high' | 'medium' | 'low';
/** `why` reads mid-sentence: "due Friday", "15% of your grade", "a test". */
export interface Priority { score: number; tier: Tier; level: 1 | 2 | 3; label: string; why: string[] }

/** Urgency (deadline) plus weight (grade share, tests, importance). 0-150ish; 70+ is high. */
export function priority(a: PriorityInput, now: number, tz: string): Priority {
  let score = 0;
  const why: string[] = [];
  const days = a.dueMs == null ? null : daysBetween(localDate(now, tz), localDate(a.dueMs, tz));
  if (a.missing) { score += 100; why.push('marked missing'); }
  else if (a.overdue) { score += 90; why.push('past its due date'); }
  else if (days === 0) { score += 70; why.push('due today'); }
  else if (days === 1) { score += 55; why.push('due tomorrow'); }
  else if (days != null && days <= 7) { score += 40 - days * 4; why.push(`due ${new Date(a.dueMs!).toLocaleDateString('en-US', { timeZone: tz, weekday: 'long' })}`); }
  else if (days == null) { score += 8; why.push('no due date'); }
  else score += 4;
  if (a.worth != null && a.worth > 0) {
    score += Math.min(25, a.worth * 250);
    if (a.worth >= 0.02) why.push(`${pctText(a.worth)} of your grade`);
  }
  if (a.kind === 'test' || a.kind === 'quiz') { score += a.kind === 'test' ? 12 : 8; why.push(a.kind === 'test' ? 'a test' : 'a quiz'); }
  if (a.kind === 'project' || a.kind === 'essay') score += 6;
  if (a.importance === 'critical') { score += 18; why.push('marked critical'); }
  else if (a.importance === 'high') { score += 8; }
  if (a.minutes != null && a.minutes >= 90 && days != null && days >= 2) { score += 6; why.push('a big job, so start early'); }
  score = Math.round(score);
  const tier: Tier = score >= 70 ? 'high' : score >= 40 ? 'medium' : 'low';
  return { score, tier, level: tier === 'high' ? 3 : tier === 'medium' ? 2 : 1, label: tier === 'high' ? 'High' : tier === 'medium' ? 'Medium' : 'Low', why };
}

export function pctText(share: number): string {
  const p = share * 100;
  return (p >= 10 ? Math.round(p) : Math.round(p * 10) / 10) + '%';
}

export type LoadLevel = 0 | 1 | 2 | 3 | 4;
export interface Load { score: number; label: 'Free' | 'Light' | 'Moderate' | 'Busy' | 'Heavy'; level: LoadLevel; minutes: number; budget: number }

/**
 * How full a day (or several) is: 0-10, where 7 means exactly your daily limit.
 * Labels are what a person would say. Over the limit is always Heavy.
 */
export function load(minutes: number, budget: number, days = 1): Load {
  const cap = Math.max(30, budget) * days;
  const score = Math.min(10, Math.round((minutes / cap) * 70) / 10);
  const level: LoadLevel = minutes <= 0 ? 0 : score < 2.5 ? 1 : score < 5 ? 2 : score < 7.5 && minutes <= cap ? 3 : 4;
  const label = (['Free', 'Light', 'Moderate', 'Busy', 'Heavy'] as const)[level];
  return { score, label, level, minutes, budget: cap };
}
