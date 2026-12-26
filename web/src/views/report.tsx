/** Report a problem: a short form that reaches the people who run Inklein, with the support email as the other way in. */
import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { SUPPORT_EMAIL } from '../config';
import { backend, profile, toast } from '../data/store';
import type { Feedback } from '../data/types';
import { isDesktop } from '../lib/desktop';
import { haptic } from '../lib/haptics';
import { Icon } from '../ui/icons';
import { Callout, Modal, Seg } from '../ui/kit';
import { route } from '../ui/router';
import { GUIDES, GuideLink, HELP } from './guides';

type Kind = Feedback['kind'];
const KINDS: [Kind, string][] = [['problem', 'Problem'], ['idea', 'Idea'], ['question', 'Question']];
const ASK: Record<Kind, [string, string]> = {
  problem: ['What went wrong?', 'What you were doing, and what happened instead.'],
  idea: ['What would make Inklein better?', 'Something missing, or something that could work better.'],
  question: ['What do you want to know?', 'Ask anything about Inklein.'],
};
const SUBJECT: Record<Kind, string> = { problem: 'Problem with Inklein', idea: 'Idea for Inklein', question: 'Question about Inklein' };
/** The public demo has no server behind it, so there a report can only go by email. */
const DEMO = import.meta.env.BASE_URL.endsWith('/demo/');

const open = signal<{ kind: Kind; page: string } | null>(null);
/** The page is noted when the form opens. Only its name: never which class or assignment is on it. */
export const openReport = (kind: Kind = 'problem') => { open.value = { kind, page: route.value.parts[0] ?? 'today' }; };

export const supportMail = (subject = 'Help with Inklein', body = '') =>
  `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ''}`;
export const SupportLink = ({ subject }: { subject?: string }) => <a class="link" href={supportMail(subject)}>{SUPPORT_EMAIL}</a>;

export function ReportHost() {
  const o = open.value;
  return o && <ReportForm key={o.page + o.kind} start={o.kind} page={o.page} />;
}

function ReportForm({ start, page }: { start: Kind; page: string }) {
  const [kind, setKind] = useState(start);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  const close = () => { open.value = null; };
  const message = text.trim();
  const send = async () => {
    setBusy(true); setErr('');
    try {
      await backend.insert<Feedback>('feedback', { kind, message, page, context: {
        app: isDesktop ? 'desktop' : matchMedia('(display-mode: standalone)').matches ? 'installed' : 'browser',
        browser: navigator.userAgent.slice(0, 400), screen: `${innerWidth}×${innerHeight}`,
      } });
      haptic(); close();
      toast('Sent. Thanks for telling us.');
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const mail = supportMail(SUBJECT[kind], message);
  return (
    <Modal title="Contact Inklein" onClose={() => { if (!busy) close(); }} foot={<>
      <button class="btn ghost" disabled={busy} onClick={close}>Cancel</button>
      {DEMO ? <a class="btn primary" href={mail}>Email it</a>
        : <button class="btn primary" disabled={!message || busy} onClick={send}>{busy ? 'Sending…' : 'Send'}</button>}
    </>}>
      <Seg label="What is this about?" value={kind} options={KINDS} onChange={setKind} />
      <label class="field"><span>{ASK[kind][0]}</span>
        <textarea class="input" ref={box} rows={5} maxLength={4000} value={text} placeholder={ASK[kind][1]} onInput={e => setText((e.target as HTMLTextAreaElement).value)} /></label>
      {kind === 'question' && <p class="small muted">It may already be answered in the <GuideLink>guides</GuideLink>.</p>}
      {kind === 'problem' && <p class="small muted">Grade looks wrong? <GuideLink to={GUIDES.fix.path}>Fix a grade</GuideLink> shows what to check.</p>}
      {err && <Callout tone="bad"><p>{err}</p><p><a class="link" href={mail}>Email it instead</a></p></Callout>}
      {DEMO ? <p class="small muted">This is the demo, so your message goes by email.</p>
        : <p class="small muted">Sends the page you're on and your browser type too. Any reply goes to {profile.value?.email ?? 'your account\'s email'}.</p>}
      <p class="small muted">Have a screenshot? Email it to <a class="link" href={mail}>{SUPPORT_EMAIL}</a>.</p>
    </Modal>
  );
}

/** Settings → Help. */
export function HelpSec() {
  const copy = async () => {
    try { await navigator.clipboard.writeText(SUPPORT_EMAIL); toast('Email address copied'); }
    catch { toast(`Couldn't copy it. The address is ${SUPPORT_EMAIL}`, { tone: 'error' }); }
  };
  return (
    <div class="card pad">
      <div class="set-row"><div class="grow"><b>Guides and answers</b><p class="small muted">Short how-tos for every part of Inklein.</p></div><a class="btn set-btn" href={HELP} target="_blank" rel="noopener"><Icon name="doc" />Open</a></div>
      <div class="set-row"><div class="grow"><b>Report a problem</b><p class="small muted">Something broken or a grade that looks wrong.</p></div><button class="btn set-btn" onClick={() => openReport()}><Icon name="flag" />Report</button></div>
      <div class="set-row"><div class="grow"><b>Share an idea</b><p class="small muted">Something you wish Inklein did.</p></div><button class="btn set-btn" onClick={() => openReport('idea')}><Icon name="sparkle" />Share</button></div>
      <div class="set-row"><div class="grow"><b>Email support</b><p class="small"><SupportLink /></p></div><button class="btn set-btn" onClick={copy}><Icon name="mail" />Copy address</button></div>
    </div>
  );
}
