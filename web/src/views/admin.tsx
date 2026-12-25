/**
 * Admin (stage 3). Only shown to accounts with the admin role; the server checks again on every call.
 * Accounts, connection and sync health, errors, app settings and an audit log. Never anyone's grades.
 */
import { useEffect, useState } from 'preact/hooks';
import { backend, settings, toast } from '../data/store';
import { Icon } from '../ui/icons';
import { Empty, Switch, askConfirm } from '../ui/kit';

interface Svc { status: string; last_success_at?: string | null; last_error?: string | null }
interface AUser { id: string; email: string | null; display_name: string | null; role: string; status: string; created_at: string; last_active_at: string | null; classes: number; services: Record<string, Svc> }
interface Run { id: string; email: string | null; service: string; trigger: string; status: string; started_at: string; error: string | null }
interface Err { id: number; at: string; severity: string; category: string; service: string | null; email: string | null; message: string }
interface Report { id: string; at: string; kind: 'problem' | 'idea' | 'question'; message: string; page: string | null; context: { app?: string; browser?: string; screen?: string }; email: string | null; name: string | null }
interface Overview {
  counts: Record<string, number>; sync: Record<string, number>; users: AUser[]; runs: Run[]; errors: Err[];
  settings: Record<string, Record<string, unknown>>; audit: { at: string; action: string; actor: string | null; target: string | null }[]; aiCalls7d: number;
  reports?: Report[];
}

const ago = (iso: string | null | undefined) => {
  if (!iso) return 'never';
  const m = (Date.now() - +new Date(iso)) / 6e4;
  return m < 1 ? 'just now' : m < 60 ? `${Math.round(m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const SVC_OK = new Set(['connected']);

type Tab = 'people' | 'reports' | 'health' | 'ai' | 'settings';
export function Admin({ section }: { section?: string }) {
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<Tab>(section === 'reports' ? 'reports' : 'people');
  useEffect(() => { if (section === 'reports') setTab('reports'); }, [section]);
  const load = () => backend.fn<Overview>('admin', '/overview', {}).then(setO).catch(e => setErr((e as Error).message));
  useEffect(() => { load(); }, []);
  if (err) return <div class="page"><Empty title="Can't open admin">{err}</Empty></div>;
  if (!o) return <div class="page"><div class="sk-group" style={{ marginTop: 30 }} role="status" aria-label="Loading">{[34, 84, 220, 160].map(h => <i key={h} class="sk" style={{ height: h }} />)}</div></div>;
  const reports = o.reports ?? [];
  const c = o.counts, runs24 = (o.sync.ok ?? 0) + (o.sync.partial ?? 0) + (o.sync.error ?? 0);
  const okRate = runs24 ? Math.round(((o.sync.ok ?? 0) / runs24) * 100) : null;

  const act = async (path: string, body: Record<string, unknown>, done: string) => {
    try { await backend.fn('admin', path, body); toast(done); load(); } catch (e) { toast((e as Error).message, { tone: 'error' }); }
  };
  const setSetting = async (key: string, value: Record<string, unknown>) => {
    try {
      const r = await backend.fn<{ key: string; value: unknown }>('admin', '/settings', { key, value });
      settings.value = { ...settings.value, [r.key]: r.value };
      setO({ ...o, settings: { ...o.settings, [r.key]: r.value as Record<string, unknown> } });
      toast('Saved');
    } catch (e) { toast((e as Error).message, { tone: 'error' }); }
  };
  const f = (o.settings.features ?? {}) as Record<string, boolean>, sy = (o.settings.sync ?? {}) as { interval_minutes?: number; paused?: boolean }, mt = (o.settings.maintenance ?? {}) as { on?: boolean; message?: string };

  return (
    <div class="page admin">
      <div class="admin-head"><h1>Admin</h1><button class="btn small" onClick={load}><Icon name="sync" />Refresh</button></div>
      <div class="stats">
        <div><b>{c.users}</b><span>accounts</span><small>{c.new7d} new this week</small></div>
        <div><b>{c.active7d}</b><span>active this week</span></div>
        <div><b>{c.classroom}</b><span>Classroom connected</span><small>{c.calendar} Calendar, {c.drive} Docs</small></div>
        <div class={c.broken ? 'warn' : ''}><b>{c.broken}</b><span>connections need attention</span></div>
        <div class={okRate != null && okRate < 90 ? 'warn' : ''}><b>{okRate == null ? '–' : okRate + '%'}</b><span>syncs OK, last 24 h</span><small>{runs24} runs</small></div>
        <div class={c.errors7d ? 'warn' : ''}><b>{c.errors7d}</b><span>open errors this week</span></div>
      </div>

      <div class="seg admin-tabs" role="tablist" aria-label="Section">
        {([['people', 'People'], ['reports', `Reports${reports.length ? ` (${reports.length})` : ''}`], ['health', 'Sync and errors'], ['ai', 'Reading'], ['settings', 'Settings']] as const).map(([k, l]) => <button key={k} role="tab" aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === 'people' && (
        <div class="card" style={{ overflow: 'hidden' }}>
          <table class="tbl">
            <thead><tr><th>Account</th><th class="hide-sm">Last active</th><th>Classroom</th><th class="hide-sm">Classes</th><th class="r"><span class="sr">Actions</span></th></tr></thead>
            <tbody>{o.users.map(u => {
              const cr = u.services.classroom;
              return (
                <tr key={u.id} class={u.status === 'disabled' ? 'excluded' : ''}>
                  <td style={{ overflowWrap: 'anywhere' }}><b>{u.display_name ?? u.email}</b>{u.role === 'admin' && <span class="badge" style={{ marginLeft: 6 }}>admin</span>}{u.status === 'disabled' && <span class="badge warn" style={{ marginLeft: 6 }}>disabled</span>}<br /><small class="faint">{u.email}</small></td>
                  <td class="hide-sm faint">{ago(u.last_active_at)}</td>
                  <td>{cr ? <span class={'badge ' + (SVC_OK.has(cr.status) ? 'good' : 'warn')} title={plain(cr.last_error)}>{cr.status}</span> : <span class="faint">not connected</span>}<br /><small class="faint">{cr ? `synced ${ago(cr.last_success_at)}` : ''}</small></td>
                  <td class="hide-sm num">{u.classes}</td>
                  <td class="r"><span class="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                    {cr && <button class="btn small ghost" onClick={() => act('/sync', { userId: u.id }, 'Sync started')}>Sync</button>}
                    {u.role !== 'admin' && <button class="btn small ghost" onClick={async () => {
                      const off = u.status === 'active';
                      if (await askConfirm(off ? `Disable ${u.email}?` : `Turn ${u.email} back on?`, { body: off ? 'They can\'t sign in or sync until you turn the account back on.' : undefined, ok: off ? 'Disable' : 'Turn on', danger: off })) act('/user', { userId: u.id, status: off ? 'disabled' : 'active' }, off ? 'Disabled' : 'Turned on');
                    }}>{u.status === 'active' ? 'Disable' : 'Enable'}</button>}
                  </span></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}

      {tab === 'reports' && (!reports.length ? <Empty title="No open reports">Problems, ideas and questions people send show up here.</Empty> : <div class="stack" style={{ gap: 6 }}>{reports.map(r => (
        <div key={r.id} class="card pad err-row report">
          <div class="grow"><span class={'badge ' + (r.kind === 'problem' ? 'warn' : '')}>{r.kind}</span> <small class="faint">{r.name ?? r.email}, {ago(r.at)}{r.page ? `, on ${r.page}` : ''}</small>
            <p class="report-msg">{r.message}</p>
            <small class="faint">{[r.context.app, r.context.screen, r.context.browser].filter(Boolean).join(' · ')}</small></div>
          <span class="row" style={{ gap: 4 }}>
            {r.email && <a class="btn small ghost" href={`mailto:${r.email}?subject=${encodeURIComponent('Your message to Inklein')}&body=${encodeURIComponent(`\n\nYou wrote:\n${r.message.slice(0, 1000)}`)}`}>Reply</a>}
            <button class="btn small ghost" onClick={() => act('/report', { reportId: r.id }, 'Marked resolved')}>Resolve</button></span>
        </div>
      ))}</div>)}

      {tab === 'health' && <>
        <section class="section">
          <div class="section-head"><h2>Recent syncs</h2></div>
          <div class="card" style={{ overflow: 'hidden' }}>
            <table class="tbl">
              <thead><tr><th>When</th><th>Account</th><th>Result</th></tr></thead>
              <tbody>{o.runs.map(r => (
                <tr key={r.id}><td class="faint">{ago(r.started_at)}<br /><small>{r.service}, {r.trigger}</small></td><td style={{ overflowWrap: 'anywhere' }}>{r.email}</td>
                  <td><span class={'badge ' + (r.status === 'ok' ? 'good' : r.status === 'running' ? '' : 'warn')}>{r.status}</span>{r.error && <><br /><small class="faint">{plain(r.error)}</small></>}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </section>
        <section class="section">
          <div class="section-head"><h2>Open errors</h2><span class="small muted">{o.errors.length}</span></div>
          {!o.errors.length ? <Empty title="No open errors">Nothing needs a look.</Empty> : <div class="stack" style={{ gap: 6 }}>{o.errors.map(e => (
            <div key={e.id} class="card pad err-row">
              <span class="grow"><b>{plain(e.message)}</b><br /><small class="faint">{ago(e.at)}, {e.category}{e.service ? `/${plain(e.service)}` : ''}{e.email ? `, ${e.email}` : ''}</small></span>
              <button class="btn small ghost" onClick={() => act('/resolve', { errorId: e.id }, 'Marked resolved')}>Resolve</button>
            </div>
          ))}</div>}
        </section>
      </>}

      {tab === 'ai' && <AiPanel />}
      {tab === 'settings' && <>
        <div class="card pad stack">
          <h3>Features</h3>
          <div class="set-row"><span class="grow">Syllabus reading<br /><small class="faint">Sends only the chosen course document to the reading service. {o.aiCalls7d} documents read this week.</small></span>
            <Switch label="Syllabus reading" on={!!f.syllabus_ai} onChange={v => setSetting('features', { ...f, syllabus_ai: v })} /></div>
          <div class="set-row"><span class="grow">Insights page</span><Switch label="Insights" on={f.insights !== false} onChange={v => setSetting('features', { ...f, insights: v })} /></div>
          <div class="set-row"><span class="grow">Send study plan to Google Calendar</span><Switch label="Calendar push" on={f.calendar_push !== false} onChange={v => setSetting('features', { ...f, calendar_push: v })} /></div>
        </div>
        <div class="card pad stack">
          <h3>Background sync</h3>
          <div class="set-row"><span class="grow">Paused<br /><small class="faint">Stops scheduled syncs for everyone. Manual sync still works.</small></span><Switch label="Pause sync" on={!!sy.paused} onChange={v => setSetting('sync', { ...sy, interval_minutes: sy.interval_minutes ?? 10, paused: v })} /></div>
          <label class="set-row"><span class="grow">Sync each account about every</span>
            <select class="input" style={{ width: 130 }} value={String(sy.interval_minutes ?? 10)} onChange={e => setSetting('sync', { ...sy, interval_minutes: Number((e.target as HTMLSelectElement).value) })}>
              {[5, 10, 15, 30, 60, 120, 240, 720].map(m => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}
            </select></label>
        </div>
        <div class="card pad stack">
          <h3>Maintenance banner</h3>
          <div class="set-row"><span class="grow">Show a banner to everyone</span><Switch label="Banner" on={!!mt.on} onChange={v => setSetting('maintenance', { ...mt, on: v })} /></div>
          <MaintMsg value={mt.message ?? ''} onSave={m => setSetting('maintenance', { ...mt, message: m })} />
        </div>
        <section class="section">
          <div class="section-head"><h2>Audit log</h2></div>
          <div class="stack" style={{ gap: 4 }}>{o.audit.map((a, i) => <p key={i} class="small"><span class="faint">{ago(a.at)}</span> {a.actor}: {a.action}{a.target ? ` (${a.target})` : ''}</p>)}</div>
        </section>
      </>}
    </div>
  );
}

interface Usage { provider: string; model: string; calls_day: number; calls_month: number; failed_day: number; avg_ms: number | null; cost_month: number }
interface EvalTotals { docs: number; method: string; categories: string; titles: string; dates: string; times: string; extraItems: number; extraCategories: number }
interface EvalDoc { id: string; via: string; ms: number; error?: string; method: boolean; categories: { expected: number; right: number; extra: number }; items: { expected: number; found: number; dateRight: number; timeRight: number; extra: number } }

/** Logged error text, without product names. */
const plain = (t: string | null | undefined) => (t ?? '').replace(/gemini[\w.-]*/gi, 'the reading service').replace(/\bAI\b/g, 'reading');

/** Provider ids as people say them: the company, not the product. */
const PROVIDER: Record<string, string> = { gemini: 'Google', anthropic: 'Anthropic', openai: 'OpenAI', groq: 'Groq' };
const provName = (p: string) => PROVIDER[p] ?? p;
/** Model ids without product names: "Google, fast" rather than a model string. */
const modelName = (m: string) => /lite/i.test(m) ? 'Fast, light' : /flash/i.test(m) ? 'Fast' : /pro/i.test(m) ? 'Thorough' : /haiku|mini|8b/i.test(m) ? 'Fast' : 'Standard';

/** Which reading services are on, what they cost, and how accurately documents are read (run on demand). */
function AiPanel() {
  const [u, setU] = useState<{ providers: string[]; usage: Usage[] } | null>(null);
  const [ev, setEv] = useState<{ total: EvalTotals; localOnly: EvalTotals; docs: EvalDoc[]; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => backend.fn<{ providers: string[]; usage: Usage[] }>('admin', '/ai', {}).then(setU).catch(e => toast((e as Error).message, { tone: 'error' }));
  useEffect(() => { load(); }, []);
  const run = async () => { setBusy(true); try { setEv(await backend.fn('admin', '/eval', {})); } catch (e) { toast((e as Error).message, { tone: 'error' }); } setBusy(false); load(); };
  return <>
    <div class="card pad stack">
      <h3>Providers</h3>
      <p class="small muted">In order of use: {u?.providers.length ? u.providers.map(provName).join(', then ') : 'none configured'}. Add an Anthropic, OpenAI or Groq key as a Supabase secret to add a fallback.</p>
      {u && (u.usage.length ? <table class="tbl"><thead><tr><th>Provider</th><th>Model</th><th class="r">Today</th><th class="r">Failed today</th><th class="r">30 days</th><th class="r">Avg time</th><th class="r">Est. cost, 30 days</th></tr></thead>
        <tbody>{u.usage.map(r => <tr key={r.provider + r.model}><td>{provName(r.provider)}</td><td>{modelName(r.model)}</td><td class="r num">{r.calls_day}</td><td class="r num">{r.failed_day}</td><td class="r num">{r.calls_month}</td><td class="r num">{r.avg_ms ? (r.avg_ms / 1000).toFixed(1) + ' s' : '–'}</td><td class="r num">${r.cost_month.toFixed(4)}</td></tr>)}</tbody></table>
        : <p class="small muted">No documents read yet.</p>)}
      <p class="xs faint">Costs are estimates from document size at paid prices; the free tier costs nothing until its daily limit.</p>
    </div>
    <div class="card pad stack">
      <h3>Reading accuracy</h3>
      <p class="small muted">Reads a fixed set of six test syllabi (lists, tables, levels, standards, points, last year's dates) the same way the app does, and checks the results against hand-checked answers. Takes about a minute and reads six documents.</p>
      <div><button class="btn" disabled={busy} onClick={run}>{busy ? 'Reading the test set…' : 'Run the accuracy check'}</button></div>
      {ev && <>
        <table class="tbl"><thead><tr><th></th><th>As the app runs</th><th>Built-in reader only</th></tr></thead><tbody>
          {(['method', 'categories', 'titles', 'dates', 'times'] as const).map(k => <tr key={k}><td>{{ method: 'Grading method', categories: 'Categories and weights', titles: 'Assignments found', dates: 'Due dates right', times: 'Due times right' }[k]}</td><td class="num">{ev.total[k]}</td><td class="num">{k === 'method' || k === 'categories' ? ev.localOnly[k] : 'not read by the built-in reader'}</td></tr>)}
          <tr><td>Extra (wrong) assignments</td><td class="num">{ev.total.extraItems}</td><td /></tr>
        </tbody></table>
        <details><summary class="link">Each document</summary>{ev.docs.map(d => <p key={d.id} class="small">{d.id}: {plain(d.via)}, {(d.ms / 1000).toFixed(1)} s{d.error ? `, failed: ${plain(d.error)}` : ''}. Method {d.method ? 'right' : 'wrong'}; categories {d.categories.right}/{d.categories.expected}; work {d.items.found}/{d.items.expected}, dates {d.items.dateRight}, times {d.items.timeRight}, extra {d.items.extra}.</p>)}</details>
        <p class="xs faint">{plain(ev.note)}</p>
      </>}
    </div>
  </>;
}

function MaintMsg({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  return (
    <div class="row">
      <input class="input grow" value={v} maxLength={300} placeholder="Sync is paused tonight for maintenance." onInput={e => setV((e.target as HTMLInputElement).value)} />
      <button class="btn small" disabled={v === value} onClick={() => onSave(v)}>Save</button>
    </div>
  );
}
