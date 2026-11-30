/** Short, contextual explanations shown the first time a section is used. Dismissable; restart from Settings. */
import type { ComponentChildren } from 'preact';
import { updatePrefs } from '../data/actions';
import { profile } from '../data/store';
import { Icon } from '../ui/icons';

export function Tip({ id, title, children }: { id: string; title: string; children: ComponentChildren }) {
  const p = profile.value;
  if (!p || p.prefs?.tips?.[id]) return null;
  return (
    <div class="tip" role="note">
      <span class="ti"><Icon name="sparkle" /></span>
      <div class="grow"><b>{title}</b><span class="muted">{children}</span></div>
      <button class="iconbtn" aria-label="Got it" onClick={() => updatePrefs({ tips: { ...(p.prefs?.tips ?? {}), [id]: true } })}><Icon name="close" /></button>
    </div>
  );
}
