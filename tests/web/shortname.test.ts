import { describe, expect, it } from 'vitest';
import { shortName } from '../../web/src/lib/shortname';

describe('a class\'s short name', () => {
  it.each([
    ['Adv-Eng: African-American Literature_S1-- (26-27)', 'African-American Lit'],
    ['Adv. Precalculus D band (2026-2027)', 'Precalc'],
    ['AT NYC History', 'AT NYC History'],
    ['B-Band AT Spanish Lit', 'AT Spanish Lit'],
    ['E- Accelerated Biology', 'Biology'],
    ['ISR - Holzinger', 'ISR'],
    ['Adv-Precalculus', 'Precalc'],
    ['Advanced Problem Solving Math', 'Problem Solving Math'],
    ['10 English', 'English'],
    ['11 Eng - African American Literature', 'African American Lit'],
    ['11th Grade English: Period 4', 'English'],
    ['English 10', 'English 10'],
    ['English 10 - Smith', 'English 10'],
    ['English 11: Coming of Age', 'Coming of Age'],
    ['Algebra 2 2025-26', 'Algebra 2'],
    ['Algebra II', 'Algebra II'],
    ['US History (Period 3)', 'US History'],
    ['Spanish 3 Honors', 'Spanish 3 Honors'],
    ['Honors Chemistry S2', 'Chemistry'],
    ['AP Calculus AB', 'AP Calculus AB'],
    ['AP English Language and Composition', 'AP Eng Lang and Comp'],
    ['AT New York City in US History', 'AT New York City'],
    ['3D Design', '3D Design'],
    ['20th Century History', '20th Century History'],
    ['Pre-Calculus', 'Precalc'],
    ['Advisory', 'Advisory'],
    ['Advanced', 'Advanced'],
    ['Health 9-10', 'Health 9-10'],
    ['Advanced Placement Biology', 'AP Biology'],
    ['2026-27', '2026-27'],
  ])('%s: %s', (name, short) => expect(shortName(name)).toBe(short));
});
