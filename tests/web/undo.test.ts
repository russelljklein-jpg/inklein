import { beforeEach, describe, expect, it } from 'vitest';
import { toasts, user } from '../../web/src/data/store';
import { forget, remember, toastUndo, undoLast } from '../../web/src/data/undo';

const tick = () => new Promise(r => setTimeout(r));
let log: string[];
beforeEach(async () => {
  user.value = { id: 'u' + Math.random(), email: null, name: null };   // a new student: nothing of anyone else's to undo
  toasts.value = []; log = []; await tick();
});

describe('undo', () => {
  it('takes back the newest change first', async () => {
    remember('a', () => log.push('a')); await tick(); remember('b', () => log.push('b')); await tick();
    await undoLast(); expect(log).toEqual(['b']);
    await undoLast(); await undoLast(); expect(log).toEqual(['b', 'a']);
    expect(toasts.value[toasts.value.length - 1].text).toBe('Nothing to undo');
  });
  it('treats changes made at once as one step, taken back in reverse', async () => {
    for (const x of ['a', 'b', 'c']) remember(x, () => log.push(x));
    await undoLast(); expect(log).toEqual(['c', 'b', 'a']);
  });
  it('joins the second half of a change to the first', async () => {
    remember('a', () => log.push('a')); await tick(); remember('b', () => log.push('b'), { join: true });
    await undoLast(); expect(log).toEqual(['b', 'a']);
  });
  it('doesn\'t undo twice after the Undo button', async () => {
    remember('a', () => log.push('a')); await tick(); toastUndo('b', () => log.push('b')); await tick();
    toasts.value[0].action!.run(); await tick();
    await undoLast(); expect(log).toEqual(['b', 'a']);
  });
  it('doesn\'t count an undo as a change', async () => {
    remember('a', () => { log.push('a'); remember('back', () => log.push('back')); }); await tick();
    await undoLast(); await undoLast(); expect(log).toEqual(['a']);
  });
  it('waits for the save, and skips one the server refused', async () => {
    let no!: () => void;
    const saved = new Promise((_, r) => { no = () => r(new Error('no')); });
    const c = remember('a', () => log.push('a'), { saved });
    saved.catch(() => forget(c));
    const u = undoLast(); await tick(); expect(log).toEqual([]);
    no(); await u; expect(log).toEqual([]);
  });
  it('never touches another student\'s changes', async () => {
    remember('a', () => log.push('a')); await tick();
    user.value = { id: 'other', email: null, name: null };
    await undoLast(); expect(log).toEqual([]);
  });
});
