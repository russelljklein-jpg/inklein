/**
 * A test set of course documents with hand-checked answers, for measuring how well Inklein reads them.
 * They mix the layouts teachers actually use: weight lists, "Level 1: Engagement … 10%" blocks, tables,
 * dates written five different ways, explicit due times, field trips that aren't work, and a document
 * from last school year. The answers are what a careful person would take from each document.
 * Today for scoring is fixed at 2026-09-01 so dates land in the 2026-27 school year.
 */
export interface Expected { method: 'weighted' | 'points' | 'standards' | 'unknown'; categories: [string, number][]; items: { title: string; due: string; time: string | null }[] }
export interface Fixture { id: string; className: string; title: string; text: string; expected: Expected }

export const EVAL_TODAY = '2026-09-01';

export const FIXTURES: Fixture[] = [
  {
    id: 'bio-weights-list', className: 'Biology', title: 'Biology Syllabus 2026-2027',
    text: `Biology – Ms. Okafor – 2026-2027
Course description: an introduction to cells, genetics and ecology.
Grading
Tests 40%
Labs 35%
Homework 25%
Late work loses 10% per day.
Major dates
Lab report 1 due Oct 14
Unit 2 Test – November 3
Lab report 2 due December 8 by 11:59 pm
Midterm review packet due 1/12`,
    expected: {
      method: 'weighted', categories: [['Tests', 40], ['Labs', 35], ['Homework', 25]],
      items: [
        { title: 'Lab report 1', due: '2026-10-14', time: null },
        { title: 'Unit 2 Test', due: '2026-11-03', time: null },
        { title: 'Lab report 2', due: '2026-12-08', time: '23:59' },
        { title: 'Midterm review packet', due: '2027-01-12', time: null },
      ],
    },
  },
  {
    id: 'history-levels', className: 'AT New York City in US History', title: 'Course Expectations',
    text: `AT New York City in US History
2026-2027 Course Expectations
Assessment
Level 1: Engagement
Discussion, preparation and participation in class and on trips.
10%
Level 2: Formative Assessments: memos, reading responses, quizzes
30%
Level 3: Source Papers / Final Assessment
60%
Calendar
Sept. 22 – Tenement Museum visit (no assignment)
Source Paper #1 due Tuesday, October 13
Source Paper #2 due Wednesday, November 4
Film memo due January 12th
Final presentations: January 14 and January 15`,
    expected: {
      method: 'weighted', categories: [['Engagement', 10], ['Formative Assessments', 30], ['Source Papers / Final Assessment', 60]],
      items: [
        { title: 'Source Paper #1', due: '2026-10-13', time: null },
        { title: 'Source Paper #2', due: '2026-11-04', time: null },
        { title: 'Film memo', due: '2027-01-12', time: null },
        { title: 'Final presentations', due: '2027-01-14', time: null },
        { title: 'Final presentations', due: '2027-01-15', time: null },
      ],
    },
  },
  {
    id: 'math-table', className: 'Algebra II', title: 'Algebra II Course Calendar',
    text: `Algebra II · Fall 2026
Grade breakdown
| Category | Weight |
| Tests | 50% |
| Quizzes | 30% |
| Problem sets | 20% |

| Date | Topic | Due |
| 9/15 | Functions | Problem set 1 |
| 9/29 | Linear systems | Quiz 1 |
| 10/20 | Quadratics | Test 1 |
| 11/10 | Polynomials | Problem set 4 (submit by 8:00 AM) |
| 12/1 | Exponentials | Quiz 3 |`,
    expected: {
      method: 'weighted', categories: [['Tests', 50], ['Quizzes', 30], ['Problem sets', 20]],
      items: [
        { title: 'Problem set 1', due: '2026-09-15', time: null },
        { title: 'Quiz 1', due: '2026-09-29', time: null },
        { title: 'Test 1', due: '2026-10-20', time: null },
        { title: 'Problem set 4', due: '2026-11-10', time: '08:00' },
        { title: 'Quiz 3', due: '2026-12-01', time: null },
      ],
    },
  },
  {
    id: 'english-points', className: 'English 10', title: 'English 10 – How you are graded',
    text: `English 10
Your grade is the total of points earned out of points possible.
Essays are worth 100 points each, reading quizzes 10 points, and participation is recorded weekly.
Essay 1 (personal narrative) – due Friday 10/2
Essay 2 (literary analysis of Macbeth) – due 13 November
Reading quiz on Act III – Monday, Oct. 19
Final essay – due 12/18 at 3:15 pm`,
    expected: {
      method: 'points', categories: [],
      items: [
        { title: 'Essay 1', due: '2026-10-02', time: null },
        { title: 'Essay 2', due: '2026-11-13', time: null },
        { title: 'Reading quiz on Act III', due: '2026-10-19', time: null },
        { title: 'Final essay', due: '2026-12-18', time: '15:15' },
      ],
    },
  },
  {
    id: 'spanish-standards', className: 'Spanish II', title: 'Spanish II Expectations',
    text: `Spanish II – Señora Díaz
How grades work: this course is standards-based. Summative assessments count twice as much as formative assessments.
Summative: unit tests, presentations, projects.
Formative: quizzes, homework, vocab checks.
Upcoming
Presentación oral – 10/23
Unidad 2 examen – 11/17
Vocab check: la comida – 9/24`,
    expected: {
      method: 'standards', categories: [['Summative', 2], ['Formative', 1]],
      items: [
        { title: 'Presentación oral', due: '2026-10-23', time: null },
        { title: 'Unidad 2 examen', due: '2026-11-17', time: null },
        { title: 'Vocab check: la comida', due: '2026-09-24', time: null },
      ],
    },
  },
  {
    id: 'driver-ed-old-term', className: 'Driver Education', title: 'Driver Education, Spring 2026',
    text: `DRIVER EDUCATION
Spring 2026
Grading Policy
Attendance – 25%
Class Participation – 25%
Midterm Exam – 25%
Final Exam – 25%
Midterm Exam: March 10
Final Exam: May 19`,
    // Last school year's dates: none of them should become work this year.
    expected: { method: 'weighted', categories: [['Attendance', 25], ['Class Participation', 25], ['Midterm Exam', 25], ['Final Exam', 25]], items: [] },
  },
];
