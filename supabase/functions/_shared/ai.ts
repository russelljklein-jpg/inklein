/**
 * One place for every AI call. Reading a document asks the configured providers in order and logs each
 * attempt (provider, model, task, time, success, size, estimated cost) to ai_calls. No document text and
 * no student details are logged, and only the document itself is ever sent.
 *
 * Providers (each used only when its key is set as a Supabase secret):
 *   gemini     GEMINI_API_KEY      its Cloud project must have billing on (paid terms: no training on the text); reads PDFs directly. The default and first choice.
 *   openai     OPENAI_API_KEY      gpt-4.1-mini by default (AI_OPENAI_MODEL). Text only here.
 *   anthropic  ANTHROPIC_API_KEY   claude-haiku-5-5 by default (AI_ANTHROPIC_MODEL). Reads PDFs.
 *   groq       GROQ_API_KEY        an open model on Groq (AI_GROQ_MODEL). Text only. Not used unless AI_PROVIDERS names it
 *                                  (the privacy policy doesn't list it; its free tier's data terms don't fit Google's rules).
 * AI_PROVIDERS (comma list) changes the order or leaves some out. Swapping providers needs no code change.
 */
import type { Sql } from './db.ts';
import type { Deps } from './google.ts';
import { optEnv } from './env.ts';
import { HttpError } from './http.ts';

export interface AiDoc { title: string; text?: string; pdf?: Uint8Array }
export interface AiAsk { system: string; schema: unknown; header: string; maxText: number }
export type Provider = 'gemini' | 'openai' | 'anthropic' | 'groq';
export class AiBusy extends Error {}
export class AiRejected extends Error {}

/** Rough prices per million tokens (input, output), for the cost estimate only. Free tiers cost nothing until passed. */
const PRICE: Record<string, [number, number]> = {
  'gemini-flash-lite-latest': [0.10, 0.40], 'gemini-flash-latest': [0.75, 3.75],
  'gemini-2.5-flash': [0.30, 2.50], 'gemini-2.5-flash-lite': [0.10, 0.40], 'gemini-2.5-pro': [1.25, 10],
  'gemini-3.6-flash': [1.50, 7.50], 'gemini-3.7-flash': [0.75, 3.75], 'gemini-3.8-flash': [0.75, 3.75],
  'gpt-4.1-mini': [0.40, 1.60], 'gpt-4.1-nano': [0.10, 0.40], 'gpt-5-mini': [0.25, 2.00],
  'claude-haiku-5-5': [0.10, 0.50], 'claude-haiku-4-5': [1, 5], 'llama-3.3-70b-versatile': [0.59, 0.79],
};
export function estimateCost(model: string, inChars: number, outChars: number): number {
  const p = PRICE[model] ?? Object.entries(PRICE).find(([k]) => model.startsWith(k))?.[1] ?? [0.5, 2];
  return Math.round(((inChars / 4) * p[0] + (outChars / 4) * p[1]) / 1e6 * 1e6) / 1e6;
}

/** Providers that have a key, in the configured order. */
export function providers(): Provider[] {
  const order = (optEnv('AI_PROVIDERS') ?? 'gemini,anthropic,openai').split(',').map(s => s.trim()) as Provider[];
  const key: Record<Provider, string> = { gemini: 'GEMINI_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', groq: 'GROQ_API_KEY' };
  return order.filter(p => key[p] && optEnv(key[p]));
}

export async function logCall(sql: Sql | null, row: { userId: string | null; provider: string; model: string; task: string; ok: boolean; ms: number; inChars: number; outChars: number; error?: string }) {
  if (!sql) return;
  try {
    await sql`insert into ai_calls (user_id, provider, model, task, ok, ms, input_chars, output_chars, est_cost_usd, error)
      values (${row.userId}, ${row.provider}, ${row.model}, ${row.task}, ${row.ok}, ${Math.round(row.ms)}, ${row.inChars}, ${row.outChars},
        ${row.ok ? estimateCost(row.model, row.inChars, row.outChars) : 0}, ${row.error?.slice(0, 300) ?? null})`;
  } catch { /* logging never breaks reading */ }
}

const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const jsonOf = (s: string) => { const m = /\{[\s\S]*\}/.exec(s); return JSON.parse(m ? m[0] : s); };

/**
 * Ask one non-Gemini provider for the same JSON the Gemini schema describes. Text documents go to all of
 * them; PDFs only to Anthropic (OpenAI and Groq get the PDF's extracted text when there is some).
 */
export async function askOther(p: Exclude<Provider, 'gemini'>, doc: AiDoc, ask: AiAsk, d: Pick<Deps, 'fetch'>, timeoutMs: number): Promise<{ raw: unknown; model: string; outChars: number }> {
  const text = doc.text ? ask.header + doc.text.slice(0, ask.maxText) : null;
  const shape = `Answer with one JSON object only, matching this JSON schema (Gemini's notation: OBJECT, ARRAY, STRING, NUMBER, INTEGER, BOOLEAN; nullable means it may be null):\n${JSON.stringify(ask.schema)}`;
  const signal = AbortSignal.timeout(timeoutMs);
  if (p === 'anthropic') {
    const model = optEnv('AI_ANTHROPIC_MODEL') ?? 'claude-haiku-5-5';
    const content = doc.pdf && !doc.text
      ? [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64(doc.pdf) } }, { type: 'text', text: ask.header + 'Read the attached PDF.' }]
      : [{ type: 'text', text: text ?? '' }];
    const r = await d.fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-api-key': optEnv('ANTHROPIC_API_KEY')!, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 4096, temperature: 0, system: `${ask.system}\n\n${shape}`, messages: [{ role: 'user', content }] }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw r.status === 429 || r.status >= 500 ? new AiBusy(`${model} ${r.status}`) : new AiRejected(`${model} ${r.status}: ${j?.error?.message ?? ''}`.slice(0, 200));
    const out = (j.content ?? []).map((c: { text?: string }) => c.text ?? '').join('');
    return { raw: jsonOf(out), model, outChars: out.length };
  }
  if (!text) throw new AiRejected(`${p} reads text only`);
  const url = p === 'openai' ? 'https://api.openai.com/v1/chat/completions' : 'https://api.groq.com/openai/v1/chat/completions';
  const model = p === 'openai' ? optEnv('AI_OPENAI_MODEL') ?? 'gpt-4.1-mini' : optEnv('AI_GROQ_MODEL') ?? 'llama-3.3-70b-versatile';
  const key = optEnv(p === 'openai' ? 'OPENAI_API_KEY' : 'GROQ_API_KEY')!;
  const r = await d.fetch(url, { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: `${ask.system}\n\n${shape}` }, { role: 'user', content: text }] }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw r.status === 429 || r.status >= 500 ? new AiBusy(`${model} ${r.status}`) : new AiRejected(`${model} ${r.status}: ${j?.error?.message ?? ''}`.slice(0, 200));
  const out = j.choices?.[0]?.message?.content ?? '';
  return { raw: jsonOf(out), model, outChars: out.length };
}

/** For the admin page: calls, failures, time and estimated cost over the last day and month. */
export async function usageSummary(sql: Sql) {
  return await sql`select provider, model,
      count(*) filter (where at > now() - interval '1 day')::int as calls_day,
      count(*) filter (where at > now() - interval '30 days')::int as calls_month,
      count(*) filter (where not ok and at > now() - interval '1 day')::int as failed_day,
      round(avg(ms) filter (where ok and at > now() - interval '30 days'))::int as avg_ms,
      coalesce(sum(est_cost_usd) filter (where at > now() - interval '30 days'), 0)::float as cost_month
    from ai_calls group by provider, model order by calls_month desc`;
}

export { HttpError };
