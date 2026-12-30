/** Small shared pieces: panels, modals, menus, toasts, toggles. */
import { haptic } from '../lib/haptics';
import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { dismissToast, toasts } from '../data/store';
import { Icon } from './icons';

export function Panel({ title, sub, onClose, children, actions }: { title: ComponentChildren; sub?: ComponentChildren; onClose: () => void; children: ComponentChildren; actions?: ComponentChildren }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !menu.value) onClose(); };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <>
      <div class="scrim" onClick={onClose} />
      <div class="panel" role="dialog" aria-modal="false" aria-label={typeof title === 'string' ? title : 'Details'}>
        <div class="panel-head">
          <div class="grow">{typeof title === 'string' ? <h2>{title}</h2> : title}{sub && <div class="small muted" style={{ marginTop: 3 }}>{sub}</div>}</div>
          {actions}
          <button class="iconbtn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div class="panel-body">{children}</div>
      </div>
    </>
  );
}

export function Modal({ title, onClose, children, foot, wide }: { title: string; onClose: () => void; children: ComponentChildren; foot?: ComponentChildren; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', k);
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus();
    return () => removeEventListener('keydown', k);
  }, []);
  return (
    <div class="modal-wrap" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div class={'modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div class="modal-head"><h2 class="grow">{title}</h2><button class="iconbtn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
        <div class="modal-body">{children}</div>
        {foot && <div class="modal-foot">{foot}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Menu: right-click on desktop, the ⋯ button or long-press on touch. Same items either way.
// ---------------------------------------------------------------------------
export interface MenuItem { label: string; icon?: string; run?: () => void; href?: string; danger?: boolean; on?: boolean; sep?: boolean; heading?: boolean; external?: boolean; /** Rarer choices: picking this swaps the menu for these. */ more?: MenuItem[] }
export const menu = signal<{ x: number; y: number; items: MenuItem[]; sheet: boolean; from: DOMRect | null } | null>(null);

export function openMenu(e: { clientX: number; clientY: number; preventDefault?: () => void; type?: string; currentTarget?: EventTarget | null }, items: MenuItem[], sheet = matchMedia('(max-width: 959px)').matches) {
  e.preventDefault?.();
  // From a button, the menu hangs off the button. From a right-click or a long press, it opens where you pointed.
  const b = e.type === 'click' && e.currentTarget instanceof HTMLButtonElement ? e.currentTarget.getBoundingClientRect() : null;
  menu.value = { x: e.clientX, y: e.clientY, items, sheet, from: b && b.width < 300 ? b : null };
}

export function MenuHost() {
  const ref = useRef<HTMLDivElement>(null);
  const m = menu.value;
  useEffect(() => {
    if (!m) return;
    const el = ref.current!;
    if (!m.sheet) {
      const w = el.offsetWidth, h = el.offsetHeight, b = m.from;   // offset sizes, so the opening animation's scale doesn't count
      const x = !b ? m.x : b.left + w > innerWidth - 8 ? b.right - w : b.left;
      const y = !b ? m.y : b.bottom + 6 + h > innerHeight - 8 && b.top - 6 - h >= 8 ? b.top - 6 - h : b.bottom + 6;
      el.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
      el.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
    }
    el.querySelector<HTMLElement>('button, a')?.focus();
    const close = (e: Event) => { if (!el.contains(e.target as Node)) menu.value = null; };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') menu.value = null;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const all = [...el.querySelectorAll<HTMLElement>('button, a')]; const i = all.indexOf(document.activeElement as HTMLElement);
        all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus(); e.preventDefault();
      }
    };
    setTimeout(() => { addEventListener('mousedown', close); addEventListener('touchstart', close); addEventListener('scroll', close, true); }, 0);
    addEventListener('keydown', key);
    return () => { removeEventListener('mousedown', close); removeEventListener('touchstart', close); removeEventListener('scroll', close, true); removeEventListener('keydown', key); };
  }, [m]);
  if (!m) return null;
  return (
    <>
      {m.sheet && <div class="scrim" style={{ zIndex: 69 }} onClick={() => (menu.value = null)} />}
      <div class={'menu' + (m.sheet ? ' sheet' : '')} ref={ref} role="menu" style={{ left: m.x, top: m.y }}>
        {m.items.map((it, i) => it.sep ? <hr key={i} /> : it.heading ? <div key={i} class="mlabel">{it.label}</div> : it.href ? (
          <a key={i} role="menuitem" href={it.href} target={it.external ? '_blank' : undefined} rel="noopener" onClick={() => (menu.value = null)}>{it.icon && <Icon name={it.icon} />}{it.label}</a>
        ) : it.more ? (
          <button key={i} role="menuitem" class="m-more" aria-haspopup="menu" onClick={() => (menu.value = { ...m, items: it.more! })}>{it.icon && <Icon name={it.icon} />}{it.label}<Icon name="chevron" /></button>
        ) : (
          <button key={i} role="menuitem" class={(it.danger ? 'danger ' : '') + (it.on ? 'on' : '')} onClick={() => { menu.value = null; it.run?.(); }}>{it.icon && <Icon name={it.icon} />}{it.label}</button>
        ))}
      </div>
    </>
  );
}

/** Long-press opens the menu on touch screens. */
export function useLongPress(fn: (e: { clientX: number; clientY: number }) => void) {
  const t = useRef<number | undefined>(undefined);
  return {
    onTouchStart: (e: TouchEvent) => { const p = e.touches[0]; t.current = window.setTimeout(() => { fn({ clientX: p.clientX, clientY: p.clientY }); haptic(); }, 480); },
    onTouchEnd: () => clearTimeout(t.current), onTouchMove: () => clearTimeout(t.current),
  };
}

export function Toasts() {
  return (
    <div class="toasts" aria-live="polite">
      {toasts.value.map(t => (
        <div key={t.id} class={'toast' + (t.tone === 'error' ? ' error' : '') + (t.choices ? ' asks' : '')} role={t.tone === 'error' ? 'alert' : 'status'}>
          <span class="grow">{t.text}</span>
          {t.choices && <span class="t-ask" role="group" aria-label={t.choices.lead}><small>{t.choices.lead}</small>
            {t.choices.options.map(o => <button key={o.label} class="t-chip" onClick={() => { haptic(); o.run(); dismissToast(t.id); }}>{o.label}</button>)}</span>}
          {t.action && <button onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>}
          <button aria-label="Dismiss" onClick={() => dismissToast(t.id)}><Icon name="close" class="sr-hide" /></button>
        </div>
      ))}
    </div>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button class="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => { haptic(); onChange(!on); }} />;
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div class="seg" role="group" aria-label={label}>
      {options.map(([v, l]) => <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

export function Check({ on, onChange, color, label }: { on: boolean; onChange: (v: boolean) => void; color?: string; label: string }) {
  return (
    <button class="check" role="checkbox" aria-checked={on} aria-label={label} style={color ? { '--c': color } : undefined}
      onClick={e => { e.stopPropagation(); onChange(!on); }}><Icon name="check" /></button>
  );
}

export function Callout({ tone, icon, children }: { tone?: 'warn' | 'bad'; icon?: string; children: ComponentChildren }) {
  return <div class={'callout' + (tone ? ' ' + tone : '')}><Icon name={icon ?? (tone ? 'alert' : 'info')} /><div class="grow">{children}</div></div>;
}

export function Empty({ title, children, action }: { title: string; children?: ComponentChildren; action?: ComponentChildren }) {
  return <div class="empty"><h3>{title}</h3>{children && <p class="small">{children}</p>}{action}</div>;
}

// ---------------------------------------------------------------------------
// In-app confirm and text questions (browser dialogs don't work everywhere Inklein runs)
// ---------------------------------------------------------------------------
interface Ask { title: string; body?: ComponentChildren; ok: string; danger?: boolean; text?: string; resolve: (v: string | boolean | null) => void }
export const asking = signal<Ask | null>(null);
export const askConfirm = (title: string, opts: { body?: ComponentChildren; ok?: string; danger?: boolean } = {}) =>
  new Promise<boolean>(r => { asking.value = { title, body: opts.body, ok: opts.ok ?? 'OK', danger: opts.danger, resolve: v => r(!!v) }; });
export const askText = (title: string, initial = '', ok = 'Save') =>
  new Promise<string | null>(r => { asking.value = { title, ok, text: initial, resolve: v => r(typeof v === 'string' ? v : null) }; });

let askN = 0;
const askKeys = new WeakMap<Ask, number>();
export function AskHost() {
  const a = asking.value;
  if (!a) return null;
  if (!askKeys.has(a)) askKeys.set(a, ++askN);
  return <AskBox key={askKeys.get(a)} a={a} />;
}

/** Keyed per question, so the text box starts with its value at once (typing right away is never overwritten). */
function AskBox({ a }: { a: Ask }) {
  const [v, setV] = useState(a.text ?? '');
  const done = (x: string | boolean | null) => { asking.value = null; a.resolve(x); };
  const ok = () => done(a.text != null ? (v.trim() || null) : true);
  return (
    <Modal title={a.title} onClose={() => done(a.text != null ? null : false)} foot={<><button class="btn ghost" onClick={() => done(a.text != null ? null : false)}>Cancel</button><button class={'btn ' + (a.danger ? 'danger' : 'primary')} onClick={ok}>{a.ok}</button></>}>
      {a.body && (typeof a.body === 'string' ? <p class="small muted">{a.body}</p> : <div class="small muted ask-body">{a.body}</div>)}
      {a.text != null && <input class="input" value={v} onInput={e => setV((e.target as HTMLInputElement).value)} onKeyDown={e => e.key === 'Enter' && ok()} />}
    </Modal>
  );
}
