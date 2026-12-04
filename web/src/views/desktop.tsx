/**
 * The browser page at the end of a desktop sign-in or Google connection (#/desktop). It sends the result to the
 * desktop app with an inklein:// link (lib/desktop) and says to go back to the app. Shown signed in or not.
 */
import { useEffect } from 'preact/hooks';
import { route } from '../ui/router';
import { Wordmark } from '../ui/brand';

export function DesktopHandoff() {
  const q = route.value.query;
  const signin = q.has('signin');
  const keep = signin ? ['handoff', 'error', 'to'] : ['connected', 'error', 'service'];
  const pass = new URLSearchParams([...q.entries()].filter(([k]) => keep.includes(k)));
  const link = `inklein://${signin ? 'signin' : 'connected'}?${pass.toString()}`;
  const err = q.get('error');
  useEffect(() => { location.href = link; }, []);
  const title = signin ? (err ? 'Signing in didn\'t finish' : 'You\'re signed in') : err === 'partial' ? 'Partly connected' : err ? 'Google didn\'t connect' : 'Connected';
  return (
    <div class="center">
      <div class="onb" style={{ textAlign: 'center', justifyItems: 'center' }}>
        <div class="mark"><Wordmark /></div>
        <h1>{title}</h1>
        <p class="muted">{err ? 'Go back to the Inklein app to try again.' : 'Inklein is opening. You can close this tab.'}</p>
        <a class="btn primary big" href={link}>Open Inklein</a>
      </div>
    </div>
  );
}
