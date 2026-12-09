import { describe, expect, it } from 'vitest';
import { guessCategory } from '../../supabase/functions/_shared/core/grades';

const cats = (...names: (string | [string, string[]])[]) => names.map((n, i) => typeof n === 'string' ? { id: 'c' + i, name: n } : { id: 'c' + i, name: n[0], matchTerms: n[1] });
const sort = (set: ReturnType<typeof cats>, titles: string[], hint: { maxPoints?: number } = {}) => titles.map(t => set.find(c => c.id === guessCategory(t, set, hint))?.name ?? null);

describe('which category work goes in, from its title', () => {
  it('summative and formative', () => {
    const set = cats('Summative Assessments', 'Formative Assessments');
    expect(sort(set, ['Unit 3 Test', 'Chapter 4 Quiz', 'HW 4.2', 'Lab Report: Density', 'DBQ Essay', 'Exit ticket 11/3', 'Final Exam', 'Formative assessment 3', 'Test review', 'Reading response #4', 'Vocab quiz', 'Project: Cell model']))
      .toEqual(['Summative Assessments', 'Formative Assessments', 'Formative Assessments', 'Summative Assessments', 'Summative Assessments', 'Formative Assessments', 'Summative Assessments', 'Formative Assessments', 'Formative Assessments', 'Formative Assessments', 'Formative Assessments', 'Summative Assessments']);
  });
  it('major and minor', () => {
    const set = cats('Major', 'Minor');
    expect(sort(set, ['Unit 2 Test', 'Quiz: Ch. 5', 'Homework 12', 'Research paper', 'Do Now', 'Socratic seminar prep', 'Presentation: Reform movements']))
      .toEqual(['Major', 'Minor', 'Minor', 'Major', 'Minor', 'Minor', 'Major']);
  });
  it('tests, quizzes, homework, labs, participation', () => {
    const set = cats('Tests', 'Quizzes', 'Homework', 'Labs', 'Participation');
    expect(sort(set, ['Unit 3 Test', 'Pop quiz', 'Problem set 7', 'Lab 4: Titration', 'Lab quiz', 'Read ch. 5 and annotate', 'Socratic seminar', 'Testimony analysis worksheet', 'Midterm']))
      .toEqual(['Tests', 'Quizzes', 'Homework', 'Labs', 'Quizzes', 'Homework', 'Participation', 'Homework', 'Tests']);
  });
  it('tests and quizzes together, and classwork', () => {
    const set = cats('Tests & Quizzes', 'Homework and Classwork', 'Projects');
    expect(sort(set, ['Quiz 3', 'Chapter 6 test', 'Warm-up 9/14', 'Worksheet: forces', 'Poster project', 'Group presentation']))
      .toEqual(['Tests & Quizzes', 'Tests & Quizzes', 'Homework and Classwork', 'Homework and Classwork', 'Projects', 'Projects']);
  });
  it('a title that names the category, and words from the course document', () => {
    const set = cats('Engagement', 'Formative Assessments', ['Source Papers / Final Assessment', ['dbq']]);
    expect(sort(set, ['Source Paper #2', 'Memo #4 Due Level 2: Formative Assessments', 'DBQ practice', 'Class discussion']))
      .toEqual(['Source Papers / Final Assessment', 'Formative Assessments', 'Source Papers / Final Assessment', 'Engagement']);
  });
  it('extra credit only for work that says so; nothing when nothing fits', () => {
    const set = cats('Tests', 'Homework', 'Extra Credit');
    expect(sort(set, ['Extra credit: museum visit', 'Field trip form', 'Unit 1 Test'])).toEqual(['Extra Credit', null, 'Tests']);
  });
  it('a title that says nothing goes by its points', () => {
    const set = cats('Major', 'Minor');
    expect(sort(set, ['The Great Gatsby'], { maxPoints: 100 })).toEqual(['Major']);
    expect(sort(set, ['The Great Gatsby'], { maxPoints: 10 })).toEqual(['Minor']);
    expect(sort(set, ['The Great Gatsby'])).toEqual([null]);
  });
});
