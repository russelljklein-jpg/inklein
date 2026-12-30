/** Which day work shows up on in the list when the student hasn't picked one: asked once in setup, and changed in Settings > General. */
import { updatePrefs } from '../data/actions';
import { listDay } from '../lib/work';
import { Seg } from '../ui/kit';

type ListDay = ReturnType<typeof listDay>;
const save = (v: ListDay) => updatePrefs({ listDay: v });
const CHOICES: [ListDay, string, string][] = [
  ['due', 'On the day it\'s due', 'The same day Classroom shows.'],
  ['before', 'The day before', 'So you know what to do tonight.'],
];

export function ListDayAsk() {
  return (
    <div class="card pad stack" style={{ gap: 10 }} role="group" aria-labelledby="list-day">
      <b id="list-day">Where should an assignment show up?</b>
      <div class="day-picks">
        {CHOICES.map(([v, name, about]) => <button key={v} class="head-pick" aria-pressed={listDay() === v} onClick={() => save(v)}><b>{name}</b><small>{about}</small></button>)}
      </div>
      <p class="small muted">You always see the real due date, and you can drag anything to another day. Change this any time in Settings.</p>
    </div>
  );
}

export function ListDayRow() {
  return (
    <div class="set-row" style={{ flexWrap: 'wrap' }}>
      <div class="grow" style={{ minWidth: 200 }}><b>Show assignments</b><p class="small muted">The day work shows up on your list. Anything you moved yourself stays where you put it.</p></div>
      <Seg label="Show assignments" value={listDay()} options={[['due', 'Day it\'s due'], ['before', 'Day before']]} onChange={save} />
    </div>
  );
}
