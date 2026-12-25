/** Small pieces with character: the photo header, the workload meter, priority bars. */
import type { ComponentChildren } from 'preact';
import type { Load } from '@core/priority';
import { useEffect, useState } from 'preact/hooks';
import { isDecoded, photoFor, type PhotoPage } from '../lib/look';
import { mins } from '../lib/format';

/**
 * Whether the app bar can sit transparent over a photo right now. Set by whichever Hero is actually on screen
 * (not guessed from the route), so a screen with no photo header always gets a bar that matches the page,
 * instead of each route needing its own hardcoded exception.
 */
export function Hero({ page, title, sub, narrow, children }: { page: PhotoPage; title: ComponentChildren; sub?: ComponentChildren; narrow?: boolean; children?: ComponentChildren }) {
  const ph = photoFor(page);
  useEffect(() => {
    document.documentElement.classList.add('has-hero');
    return () => document.documentElement.classList.remove('has-hero');
  }, []);
  useEffect(() => {
    if (!ph) return;
    document.documentElement.classList.add('has-hero-photo');
    return () => document.documentElement.classList.remove('has-hero-photo');
  }, [!!ph]);
  // A photo already decoded paints with the page. One that isn't waits invisibly, then fades in once, instead of drawing in strips.
  const [ready, setReady] = useState(() => !ph || isDecoded(ph.src));
  return (
    <header class={'hero' + (ph ? '' : ' nophoto')}>
      {ph && <div class="hero-photo" style={{ '--pos': ph.pos }}><img src={ph.src} alt="" decoding={ready ? 'sync' : 'async'} fetchpriority="high" class={ready ? undefined : 'wait'}
        onLoad={e => { if (!ready) { const el = e.currentTarget; el.decode().catch(() => {}).finally(() => { el.classList.remove('wait'); el.classList.add('in'); setReady(true); }); } }} /></div>}
      {ph && <div class="hero-fx" aria-hidden="true"><i /><i /><i /></div>}
      <div class={'hero-in' + (narrow ? ' narrow' : '')}>
        <h1>{title}</h1>
        {sub && <div class="sub">{sub}</div>}
        {children}
      </div>
    </header>
  );
}

/** Workload as three rising bars: light, moderate, busy. Red when it's a heavy day. */
export function Meter({ level, large, title }: { level: number; large?: boolean; title?: string }) {
  return <span class={'bars' + (large ? ' lg' : '') + (level >= 4 ? ' heavy' : '')} data-l={Math.min(3, level)} title={title} aria-hidden="true"><i /><i /><i /></span>;
}

/** "▂▄▆ Busy · 2h 35m" */
export function LoadText({ l, showMins = true }: { l: Load; showMins?: boolean }) {
  return (
    <span class="day-load" title={`${l.label}: about ${mins(l.minutes)} of work`}>
      <Meter level={l.level} /><b>{l.label}</b>{showMins && l.minutes > 0 && <span class="mins">{mins(l.minutes)}</span>}
    </span>
  );
}

export function Bars({ level }: { level: number }) {
  return <span class="bars" data-l={level} aria-hidden="true"><i /><i /><i /></span>;
}
