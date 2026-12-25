/** Inviting people to an event by email. Google Calendar sends the invitation. */
import { useState } from 'preact/hooks';
import { MAX_GUESTS, readEmails } from '@core/invites';
import { connectGoogle } from '../data/actions';
import { calendarConn } from '../lib/derive';
import { Icon } from '../ui/icons';

export function Guests({ list, onChange, text, onText }: { list: string[]; onChange: (g: string[]) => void; text: string; onText: (t: string) => void }) {
  const [bad, setBad] = useState(false);
  // 'failing' is one failed call to Google, not a lost connection: the next one may work.
  if (!['connected', 'failing'].includes(calendarConn.value?.status ?? '')) return <p class="xs faint">To invite people by email, <button type="button" class="link" onClick={() => connectGoogle('calendar', '/calendar')}>connect Google Calendar</button>.</p>;
  const take = () => {
    const { emails, rest } = readEmails(text);
    if (emails.length) onChange([...new Set([...list, ...emails])].slice(0, MAX_GUESTS));
    onText(rest); setBad(!!rest);
  };
  return (
    <div class="field"><span>Invite people</span>
      {list.length > 0 && <div class="guests">{list.map(g => <span key={g} class="guest">{g}<button type="button" aria-label={`Remove ${g}`} onClick={() => onChange(list.filter(x => x !== g))}><Icon name="close" /></button></span>)}</div>}
      {list.length < MAX_GUESTS && <input class="input" type="text" inputMode="email" autocomplete="off" autocapitalize="off" aria-label="Email to invite" aria-invalid={bad} placeholder="name@school.edu" value={text}
        onInput={e => { onText((e.target as HTMLInputElement).value); setBad(false); }} onBlur={take}
        onKeyDown={e => { if ((e.key === 'Enter' || e.key === ',' || e.key === ' ') && text.trim()) { e.preventDefault(); take(); } }} />}
      {bad ? <small class="xs" style={{ color: 'var(--bad)' }}>That isn't a full email address.</small>
        : list.length > 0 && <small class="xs faint">Google Calendar emails them the invitation, and again if you change or delete this.</small>}
    </div>
  );
}
