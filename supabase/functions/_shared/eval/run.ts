/**
 * Run the test set through the same reading the app uses (Inklein's own reader, then AI, then the same
 * choice between them) and score it. Admin-only; doesn't count toward anyone's daily AI limit and saves
 * nothing but the AI call log.
 */
import type { Sql } from '../db.ts';
import type { Deps } from '../google.ts';
import { chooseProposal, localGrading, normalizeItems, normalizeSyllabus, schoolYearOf } from '../core/syllabus.ts';
import { askAI } from '../docs.ts';
import { EVAL_TODAY, FIXTURES } from './fixtures.ts';
import { scoreGrading, scoreItems, total, type DocScore } from './score.ts';

export async function runEval(sql: Sql, userId: string, d: Deps, until: number) {
  const rows: (DocScore & { id: string; via: string; ms: number; localOnly: ReturnType<typeof scoreGrading>; error?: string })[] = [];
  for (const f of FIXTURES) {
    if (Date.now() > until - 15_000) break;
    const local = localGrading(f.text);
    const t0 = Date.now();
    try {
      const r = await askAI(sql, userId, 'eval', { title: f.title, text: f.text }, f.className, d, { deadline: Math.min(until - 5_000, Date.now() + 25_000), fresh: true });
      const chosen = chooseProposal(normalizeSyllabus(r.raw), local);
      const items = normalizeItems(r.raw, EVAL_TODAY, schoolYearOf(f.title, f.text));
      rows.push({ id: f.id, via: `${r.provider} ${r.model}`, ms: Date.now() - t0, ...scoreGrading(chosen, f.expected), items: scoreItems(items, f.expected, EVAL_TODAY), localOnly: scoreGrading(local, f.expected) });
    } catch (e) {
      rows.push({ id: f.id, via: 'none', ms: Date.now() - t0, ...scoreGrading(local, f.expected), items: scoreItems([], f.expected, EVAL_TODAY), localOnly: scoreGrading(local, f.expected), error: (e as Error).message });
    }
  }
  return {
    total: total(rows), localOnly: total(rows.map(r => ({ ...r, ...r.localOnly, items: { ...r.items } }))), docs: rows,
    note: 'Class association is by construction: Inklein reads a class\'s documents from that class in Classroom (or the class you upload to), so it isn\'t scored here.',
  };
}
