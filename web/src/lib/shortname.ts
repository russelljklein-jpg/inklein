/**
 * A class's short label, made from the name its teacher typed. Teachers put bands, levels, grades and years
 * around the subject ("E- Accelerated Biology", "Adv-Eng: African-American Literature_S1-- (26-27)"), so this
 * takes those off and keeps the subject ("Biology", "African-American Lit").
 */
const MAX = 20;

/** Bands, terms and years: never part of the subject. */
const NOISE: RegExp[] = [
  /\([^)]*\)?|\[[^\]]*\]?/g,
  /\b(20)?\d\d\s*[-–/]\s*(20)?\d\d\b(?!\s*century)/gi, /\b20[2-9]\d\b/g,
  /\b(s|sem|semester|q|quarter|t|tri|trimester|term)\s*\.?\s*[1-4]\b/gi, /\b(fall|spring|winter)(\s+(semester|term))?\s*$/i,
  /\b[a-h]\d?[\s-]*(band|block)\b|\b(band|block|period|per\.|pd\.?|section|sec\.)\s*[-#]?\s*([a-h]|\d+)\b/gi, /\b\d(st|nd|rd|th)\s+(period|block)\b/gi,
];
const LEVEL = /^(advanced topics in|adv(anced)?|accel(erated)?|hon(ors|ours)?|regular|college prep|cp)(?![a-z])[\s.:/-]*/i;
/** A grade or a course code in front: "10 English", "11th Grade English", "1204 English". Not "3D Design" or "20th Century". */
const GRADE = /^(grade\s+([6-9]|1[0-2])|([6-9]|1[0-2])(th)?\s+grade|[6-9]|1[0-2]|\d{3,}[\d.]*)(?=[\s:.-]+[a-z])[\s:.-]+/i;
const BAND = /^[a-h]\d?\s*[-–:]\s+(?=\S)/i;
/** A department on its own says less than the topic after it. */
const DEPARTMENT = /^(eng(lish)?|ela|hist(ory)?|math(ematics)?|sci(ence)?|humanities|social studies|art|seminar|elective)\.?(\s+([6-9]|1[0-2]|i{1,3}|iv))?$/i;
const TOPIC = /\b(lit(erature)?|writing|poetry|drama|history|hist|studies|calc\w*|precalc\w*|algebra|geometry|stat(istic)?s|math\w*|bio(logy)?|chem(istry)?|physics|science|language|composition|econ(omics)?|psych(ology)?|gov(ernment)?|art|music)\b/i;

/** Always said short, then said short only when the name doesn't fit. */
const SHORT: [RegExp, string][] = [[/\bliterature\b/gi, 'Lit'], [/\bpre-?\s?calculus\b/gi, 'Precalc'], [/\bmathematics\b/gi, 'Math']];
const SHORTER: [RegExp, string][] = [
  [/\bintroduction\b/gi, 'Intro'], [/\bcomputer science\b/gi, 'Comp Sci'], [/\benvironmental\b/gi, 'Env'], [/\bgovernment\b/gi, 'Gov'], [/\bpsychology\b/gi, 'Psych'],
  [/\beconomics\b/gi, 'Econ'], [/\bstatistics\b/gi, 'Stats'], [/\bcomposition\b/gi, 'Comp'], [/\blanguage\b/gi, 'Lang'], [/\bchemistry\b/gi, 'Chem'], [/\bbiology\b/gi, 'Bio'], [/\bhistory\b/gi, 'Hist'], [/\benglish\b/gi, 'Eng'],
];

const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/^[\s\-–—:|,./&]+|[\s\-–—:|,/&]+$/g, '');

/** Takes levels, bands and grades off the front, in whatever order they come. */
function subject(part: string): string {
  let s = tidy(part);
  for (;;) {
    const next = tidy(s.replace(BAND, '').replace(LEVEL, '').replace(GRADE, ''));
    if (next === s || !next) return next;
    s = next;
  }
}

/** Fits a label in the space there is, ending on a whole word when it can. */
export function fit(name: string): string {
  if (name.length <= MAX) return name;
  let s = '';
  for (const w of name.split(' ')) { if ((s + ' ' + w).trim().length > MAX) break; s = (s + ' ' + w).trim(); }
  s = s.replace(/(\s+(in|of|and|to|the|for|a|an|&|with|on))+$/i, '');
  return s.length >= 4 ? s : name.slice(0, MAX - 1) + '…';
}

export function shortName(name: string): string {
  let s = name.replace(/_/g, ' ').replace(/\badvanced placement\b/gi, 'AP');
  for (const re of NOISE) s = s.replace(re, ' ');
  const parts = s.replace(BAND, '').split(/\s*[:|]\s*|\s+[-–—]+\s*|\s*[-–—]+\s+/).map(subject).filter(Boolean);
  if (!parts.length) return fit(tidy(name) || name);
  s = (DEPARTMENT.test(parts[0]) && parts.slice(1).find(p => TOPIC.test(p) || p.includes(' '))) || parts[0];
  for (const [re, to] of SHORT) s = s.replace(re, to);
  for (const [re, to] of SHORTER) { if (s.length <= MAX) break; s = s.replace(re, to); }
  return fit(s);
}
