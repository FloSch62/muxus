import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PtyEndings, type EndablePty } from '../../../server/src/local/pty-endings.js';

interface FakePty extends EndablePty {
  kills: number;
  exit(): void;
}

/** A terminal whose shell exits when the test says so. */
function fakePty(log: string[], name: string): FakePty {
  const listeners: (() => void)[] = [];
  const pty: FakePty = {
    kills: 0,
    kill: () => {
      pty.kills += 1;
      log.push(`kill ${name}`);
    },
    onExit: (listener) => {
      const told = () => listener({ exitCode: 0 });
      listeners.push(told);
      return { dispose: () => undefined };
    },
    exit: () => {
      log.push(`exit ${name}`);
      for (const listener of listeners.splice(0)) listener();
    },
  };
  return pty;
}

const settle = async () => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
};

describe('ending terminals', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('ends them one after the other on Windows, each after the exit of the one before', async () => {
    const log: string[] = [];
    const endings = new PtyEndings(true);
    const a = endings.track(fakePty(log, 'a'));
    const b = endings.track(fakePty(log, 'b'));
    const c = endings.track(fakePty(log, 'c'));
    for (const pty of [a, b, c]) endings.end(pty);
    await settle();
    expect(log).toEqual(['kill a']);
    a.exit();
    await settle();
    expect(log).toEqual(['kill a', 'exit a', 'kill b']);
    b.exit();
    await settle();
    c.exit();
    await settle();
    expect(log).toEqual(['kill a', 'exit a', 'kill b', 'exit b', 'kill c', 'exit c']);
  });

  it('ends the first at once, with none before it to wait for', () => {
    const log: string[] = [];
    const endings = new PtyEndings(true);
    const a = endings.track(fakePty(log, 'a'));
    const b = endings.track(fakePty(log, 'b'));
    endings.end(a);
    endings.end(b);
    expect(log).toEqual(['kill a']);
  });

  it('ends them at once elsewhere', () => {
    const log: string[] = [];
    const endings = new PtyEndings(false);
    const a = endings.track(fakePty(log, 'a'));
    const b = endings.track(fakePty(log, 'b'));
    endings.end(a);
    endings.end(b);
    expect(log).toEqual(['kill a', 'kill b']);
  });

  it('does not end a terminal twice, nor one whose shell has exited', async () => {
    for (const inTurn of [true, false]) {
      const log: string[] = [];
      const endings = new PtyEndings(inTurn);
      const gone = endings.track(fakePty(log, 'gone'));
      const asked = endings.track(fakePty(log, 'asked'));
      gone.exit();
      endings.end(gone);
      endings.end(asked);
      endings.end(asked);
      await settle();
      expect(gone.kills).toBe(0);
      expect(asked.kills).toBe(1);
    }
  });

  it('skips a terminal whose shell exits while it waits for its turn', async () => {
    const log: string[] = [];
    const endings = new PtyEndings(true);
    const a = endings.track(fakePty(log, 'a'));
    const b = endings.track(fakePty(log, 'b'));
    const c = endings.track(fakePty(log, 'c'));
    for (const pty of [a, b, c]) endings.end(pty);
    await settle();
    b.exit();
    a.exit();
    await settle();
    expect(b.kills).toBe(0);
    expect(log).toEqual(['kill a', 'exit b', 'exit a', 'kill c']);
  });

  it('goes on to the next when a shell will not go', async () => {
    const log: string[] = [];
    const endings = new PtyEndings(true, 2000);
    const a = endings.track(fakePty(log, 'a'));
    const b = endings.track(fakePty(log, 'b'));
    endings.end(a);
    endings.end(b);
    await vi.advanceTimersByTimeAsync(1999);
    expect(log).toEqual(['kill a']);
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(['kill a', 'kill b']);
  });

  it('ends all that still run when the server closes, and waits for them', async () => {
    const log: string[] = [];
    const endings = new PtyEndings(true);
    const a = endings.track(fakePty(log, 'a'));
    const b = endings.track(fakePty(log, 'b'));
    const c = endings.track(fakePty(log, 'c'));
    c.exit();
    endings.end(a);
    let closed = false;
    void endings.endAll().then(() => (closed = true));
    await settle();
    a.exit();
    await settle();
    expect(closed).toBe(false);
    expect(log).toEqual(['exit c', 'kill a', 'exit a', 'kill b']);
    b.exit();
    await settle();
    expect(closed).toBe(true);
    expect(a.kills + b.kills + c.kills).toBe(2);
  });

  it('ends a terminal it was never told of', async () => {
    const log: string[] = [];
    const endings = new PtyEndings(true);
    const stranger = fakePty(log, 'stranger');
    endings.end(stranger);
    endings.end(stranger);
    await settle();
    expect(stranger.kills).toBe(1);
    stranger.exit();
    endings.end(stranger);
    await settle();
    expect(stranger.kills).toBe(1);
  });

  it('has nothing to wait for with no terminal open', async () => {
    await expect(new PtyEndings(true).endAll()).resolves.toBeUndefined();
  });
});
