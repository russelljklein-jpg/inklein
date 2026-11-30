/** Small pieces with character: the photo header, the workload meter, priority bars. */
import type { ComponentChildren } from 'preact';
import type { Load } from '@core/priority';
import { photoFor, type Page } from '../lib/look';
import { mins } from '../lib/format';

export function Hero({ page, title, sub, narrow, children }: { page: Page; title: ComponentChildren; sub?: ComponentChildren; narrow?: boolean; children?: ComponentChildren }) {
  const ph = photoFor(page);
  return (
    <header class={'hero' + (ph ? '' : ' nophoto')}>
      {ph && <div class="hero-photo" style={{ '--pos': ph.pos }}><img src={ph.src} alt="" decoding="async" fetchpriority="high" /></div>}
      {ph && <div class="hero-fx" aria-hidden="true"><i /><i /><i /></div>}
      <div class={'hero-in' + (narrow ? ' narrow' : '')}>
        <h1>{title}</h1>
        {sub && <div class="sub">{sub}</div>}
        {children}
      </div>
    </header>
  );
}

export function Meter({ level, large, title }: { level: number; large?: boolean; title?: string }) {
  return <span class={'meter' + (large ? ' lg' : '')} data-l={level} title={title} aria-hidden="true"><i /><i /><i /><i /></span>;
}

/** "▂▄▆ Busy · 2h 35m" */
export function LoadText({ l, showMins = true }: { l: Load; showMins?: boolean }) {
  return (
    <span class="day-load" title={`Workload ${l.score} of 10 (7 is your daily limit)`}>
      <Meter level={l.level} /><b>{l.label}</b>{showMins && l.minutes > 0 && <span class="mins">{mins(l.minutes)}</span>}
    </span>
  );
}

export function Bars({ level }: { level: number }) {
  return <span class="bars" data-l={level} aria-hidden="true"><i /><i /><i /></span>;
}
