import { describe, expect, it } from 'vitest';
import { teacherNote } from '../web/src/lib/details';

describe('teacherNote', () => {
  it('is empty when a document or gradebook only says where the work came from', () => {
    expect(teacherNote({ source: 'syllabus', description: 'From "Course Expectations 2026-27".' })).toBe('');
    expect(teacherNote({ source: 'gradebook', description: 'From the teacher\'s gradebook "Algebra "B" grades".' })).toBe('');
    expect(teacherNote({ source: 'classroom', description: null })).toBe('');
  });
  it('keeps what the teacher wrote', () => {
    expect(teacherNote({ source: 'syllabus', description: 'Read pp. 4-9.\n\nFrom "Syllabus".' })).toBe('Read pp. 4-9.');
    expect(teacherNote({ source: 'classroom', description: ' From "Hamlet". ' })).toBe('From "Hamlet".');
  });
});
