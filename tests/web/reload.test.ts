import { describe, expect, it } from 'vitest';
import type { Backend } from '../../web/src/data/backend';
import { backend, put, reload, sessions, setBackend } from '../../web/src/data/store';
import type { Session, Snapshot } from '../../web/src/data/types';

/** A server whose answers take a moment: each load returns what was there when it was asked. */
function slow() {
  const rows: Session[] = [];
  let loads = 0;
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  const nothing = async () => {};
  const b = {
    kind: 'mock', insertMany: nothing, update: nothing, updateMany: nothing, remove: nothing, removeMany: nothing, removeWhere: nothing,
    async load() { loads++; const now = [...rows]; await wait(20); return { sessions: now, integrations: [], calendars: [], events: [] } as unknown as Snapshot; },
    async insert(_t: string, row: Session) { await wait(5); rows.push(row); await wait(5); return row; },
  } as unknown as Backend;
  return { b, loads: () => loads };
}

describe('loading while something is being added', () => {
  it('never drops what was just added', async () => {
    const s = slow(); setBackend(s.b);
    const loading = reload();
    put(sessions, await backend.insert<Session>('study_sessions', { id: 'new' } as Session));
    expect(sessions.value.map(x => x.id)).toEqual(['new']);
    await loading;
    expect(sessions.value.map(x => x.id)).toEqual(['new']);
    expect(s.loads()).toBe(2);
  });
  it('loads once when nothing changed', async () => {
    const s = slow(); setBackend(s.b);
    await reload();
    expect(s.loads()).toBe(1);
  });
});
