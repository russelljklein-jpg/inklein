/**
 * Choosing Gemini models on the free tier. Pure: no I/O.
 *
 * Every free model has its own quota, and a busy model is usually not the only one, so the server
 * asks Google which models exist and rotates through every Flash model instead of relying on one.
 */

export interface GModel { name: string; supportedGenerationMethods?: string[] }

/** Used when the model list can't be fetched. Missing ones just answer 404 and get skipped. */
export const FALLBACK_MODELS = [
  'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite',
];

const SKIP = /(image|tts|audio|live|embed|thinking|-exp|computer|robot|native|learnlm|8b|preview-\d\d-\d\d|-\d{3}$)/;

/**
 * Flash text models from Google's list. Full and lite alternate (stable before preview, newest first in
 * each), so a lite model, which has its own and usually larger free quota, is never more than one try away.
 */
export function rankModels(models: GModel[]): string[] {
  const all = models
    .map(m => ({ id: String(m.name ?? '').replace(/^models\//, ''), methods: m.supportedGenerationMethods ?? [] }))
    .filter(m => m.methods.includes('generateContent') && /^gemini-/.test(m.id) && /flash/.test(m.id) && !SKIP.test(m.id))
    .map(m => ({
      id: m.id,
      v: /latest/.test(m.id) ? 99 : parseFloat(/^gemini-(\d+(?:\.\d+)?)/.exec(m.id)?.[1] ?? '0'),
      lite: /lite/.test(m.id),
      pre: /preview/.test(m.id),
    }))
    .filter(m => m.v >= 2)
    .sort((a, b) => (+a.pre - +b.pre) || (b.v - a.v) || a.id.localeCompare(b.id));
  const full = all.filter(m => !m.lite).map(m => m.id), lite = all.filter(m => m.lite).map(m => m.id);
  return interleave(full, lite);
}

export function interleave(a: string[], b: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) { if (a[i]) out.push(a[i]); if (b[i]) out.push(b[i]); }
  return out;
}

/** Try order for one request: the model that last worked first, then the ranked list, minus resting ones. */
export function tryOrder(ranked: string[], state: { model: string; coolUntil: number; lastOk: number }[], now: number): string[] {
  const resting = new Set(state.filter(s => s.coolUntil > now).map(s => s.model));
  const good = state.filter(s => !resting.has(s.model) && s.lastOk > 0 && ranked.includes(s.model)).sort((a, b) => b.lastOk - a.lastOk)[0]?.model;
  return [...new Set([good, ...ranked].filter((m): m is string => !!m && !resting.has(m)))];
}

/** How long (ms) to leave a model alone after an error. 0 means the error isn't about the model. */
export function cooldownFor(status: number, err?: { message?: string; details?: unknown[] }): number {
  const msg = err?.message ?? '';
  const det = JSON.stringify(err?.details ?? []);
  if (status === 404) return 24 * 3600e3;                                   // no such model for this key
  if (status === 429) {
    if (/limit:\s*0\b/.test(msg)) return 24 * 3600e3;                       // not on the free tier
    if (/per.?day|PerDay/i.test(msg + det)) return 3 * 3600e3;               // daily quota used up for this model
    const m = /"retryDelay":"(\d+(?:\.\d+)?)s"/.exec(det);
    return m ? Math.min(Math.max(parseFloat(m[1]) * 1000, 5000), 120000) : 60000;
  }
  if (status >= 500) return 8000;                                          // overloaded: try another model, come back soon
  return 0;
}

/** Minutes to wait before trying a job again after every model was busy. */
export function backoffMinutes(attempt: number): number {
  return [2, 5, 15, 30, 60, 120, 240, 360][Math.max(0, Math.min(attempt - 1, 7))];
}
