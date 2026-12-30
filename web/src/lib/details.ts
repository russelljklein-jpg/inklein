import type { Assignment } from '../data/types';

/**
 * What the teacher wrote about the work, or '' when they wrote nothing. Work from a course document or a
 * gradebook ends in a line Inklein adds to say where it came from (From "Syllabus".), which isn't instructions.
 */
export function teacherNote(a: Pick<Assignment, 'source' | 'description'>): string {
  const text = (a.description ?? '').trim();
  return a.source === 'syllabus' || a.source === 'gradebook' ? text.replace(/(^|\n)From (the teacher's gradebook )?"[^\n]*"\.$/, '').trim() : text;
}
