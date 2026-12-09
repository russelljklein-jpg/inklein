// The AI layer: Gemini first, other providers only when they have a key, every attempt logged (`npm run test:db` first).
import postgres from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { askAI, newInstanceForTests, resetGeminiForTests } from '../../supabase/functions/_shared/reader';
import { estimateCost, providers } from '../../supabase/functions/_shared/ai';

const sql = postgres({ host: '/tmp', port: 54329, user: 'postgres', database: 'inklein', onnotice: () => {} });
const db = sql as never as Parameters<typeof askAI>[0];
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const answer = { isGradingDocument: true, method: 'weighted', missing: 'unknown', categories: [{ name: 'Tests', weight: 100 }], items: [] };
const calls: string[] = [];
let gemini: 'ok' | 'busy' = 'busy';
const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
  const u = new URL(String(input));
  calls.push(u.host);
  if (u.host === 'generativelanguage.googleapis.com') {
    if (u.pathname === '/v1beta/models') return ok({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] });
    if (gemini === 'busy') return new Response(JSON.stringify({ error: { message: 'high demand' } }), { status: 503 });
    return ok({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
  }
  if (u.host === 'api.anthropic.com') {
    expect(JSON.parse(String(init.body)).system).toMatch(/JSON schema/);
    return ok({ content: [{ type: 'text', text: 'Here you go: ' + JSON.stringify(answer) }] });
  }
  return new Response('{}', { status: 404 });
};
const d = { fetch: fetch as typeof globalThis.fetch, sleep: async () => {} };
const doc = { title: 'Syllabus', text: 'Tests 100%' };

beforeEach(async () => {
  resetGeminiForTests(); calls.length = 0;
  process.env.GEMINI_API_KEY = 'g'; delete process.env.ANTHROPIC_API_KEY; delete process.env.OPENAI_API_KEY; delete process.env.GROQ_API_KEY; delete process.env.AI_PROVIDERS;
  await sql`delete from ai_calls where task like 'test-%'`;
  await sql`delete from ai_answer_cache`;
});
afterAll(() => sql.end());

describe('AI providers', () => {
  it('uses only providers that have a key, in the configured order', () => {
    expect(providers()).toEqual(['gemini']);
    process.env.ANTHROPIC_API_KEY = 'a'; process.env.GROQ_API_KEY = 'q';
    expect(providers()).toEqual(['gemini', 'anthropic', 'groq']);
    process.env.AI_PROVIDERS = 'groq,gemini';
    expect(providers()).toEqual(['groq', 'gemini']);
  });

  it('reads with Gemini and logs the call without the document', async () => {
    gemini = 'ok';
    const r = await askAI(db, null, 'test-read', doc, 'Biology', d, { deadline: Date.now() + 20_000 });
    expect(r).toMatchObject({ provider: 'gemini', model: 'gemini-2.5-flash' });
    const [row] = await sql`select provider, model, ok, input_chars, error from ai_calls where task = 'test-read'`;
    expect(row).toMatchObject({ provider: 'gemini', model: 'gemini-2.5-flash', ok: true, error: null });
    expect(row.input_chars).toBeGreaterThan(doc.text.length + 2000);   // the instructions count too
  });

  it('falls back to the next provider when Gemini is busy, and logs both', async () => {
    gemini = 'busy'; process.env.ANTHROPIC_API_KEY = 'a';
    const r = await askAI(db, null, 'test-fallback', doc, 'Biology', d, { deadline: Date.now() + 20_000 });
    expect(r).toMatchObject({ provider: 'anthropic', raw: answer });
    expect((await sql`select provider, ok from ai_calls where task = 'test-fallback' order by id`).map(x => [x.provider, x.ok])).toEqual([['gemini', false], ['anthropic', true]]);
  });

  it('says busy (so the document is tried again later) when nobody answers', async () => {
    gemini = 'busy';
    await expect(askAI(db, null, 'test-busy', doc, 'Biology', d, { deadline: Date.now() + 20_000 })).rejects.toThrow(/busy/);
  });

  it('remembers across function runs which model is out of quota and which one worked', async () => {
    const asked: string[] = [];
    const f = async (input: string | URL | Request) => {
      const u = new URL(String(input));
      if (u.pathname === '/v1beta/models') return ok({ models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'].map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) });
      const model = /models\/([^:]+):/.exec(u.pathname)![1];
      asked.push(model);
      if (model === 'gemini-2.5-flash') return new Response(JSON.stringify({ error: { message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 20 per day' } }), { status: 429 });
      return ok({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
    };
    const dd = { fetch: f as typeof globalThis.fetch, sleep: async () => {} };
    expect((await askAI(db, null, 'test-shared', doc, 'Biology', dd, { deadline: Date.now() + 20_000, fresh: true })).model).toBe('gemini-2.5-flash-lite');
    expect(asked).toEqual(['gemini-2.5-flash', 'gemini-2.5-flash-lite']);
    await new Promise(r => setTimeout(r, 50));   // the state is saved in the background
    newInstanceForTests(); asked.length = 0;
    expect((await askAI(db, null, 'test-shared', doc, 'Biology', dd, { deadline: Date.now() + 20_000, fresh: true })).model).toBe('gemini-2.5-flash-lite');
    expect(asked).toEqual(['gemini-2.5-flash-lite']);
  });

  it('reuses the answer for a classmate\'s identical copy, and asks again for a recheck or a changed file', async () => {
    gemini = 'ok';
    await askAI(db, null, 'test-cache', doc, 'Biology', d, { deadline: Date.now() + 20_000 });
    calls.length = 0;
    const again = await askAI(db, null, 'test-cache', doc, 'Biology', d, { deadline: Date.now() + 20_000 });
    expect(again).toMatchObject({ provider: 'cache', model: 'gemini-2.5-flash', raw: answer });
    expect(calls).toEqual([]);
    await askAI(db, null, 'test-cache', doc, 'Biology', d, { deadline: Date.now() + 20_000, fresh: true });
    await askAI(db, null, 'test-cache', { ...doc, text: 'Tests 100%, quizzes 0%' }, 'Biology', d, { deadline: Date.now() + 20_000 });
    expect(calls.filter(h => h === 'generativelanguage.googleapis.com').length).toBeGreaterThanOrEqual(2);
    expect((await sql`select provider from ai_calls where task = 'test-cache' order by id`).map(x => x.provider)).toEqual(['gemini', 'cache', 'gemini', 'gemini']);
  });

  it('estimates cost from size', () => {
    expect(estimateCost('gemini-2.5-flash', 40_000, 4_000)).toBeCloseTo(0.0055, 4);
    expect(estimateCost('unknown-model', 0, 0)).toBe(0);
  });
});
