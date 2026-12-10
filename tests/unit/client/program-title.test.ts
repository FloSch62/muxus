import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_PROGRAM_TITLE_LENGTH,
  PROGRAM_TITLE_INTERVAL_MS,
  attachProgramTitle,
  nameFromTitle,
  plainProgramTitle,
} from '../../../client/src/terminal/program-title.js';

describe('the name in a title', () => {
  it('is all of it over Telnet, where a console server says what the console belongs to', () => {
    expect(nameFromTitle('telnet', 'R3')).toBe('R3');
    expect(nameFromTitle('telnet', 'Core switch 1')).toBe('Core switch 1');
  });

  it('is the host of a shell’s prompt, without the directory', () => {
    for (const kind of ['ssh', 'telnet'] as const) {
      for (const title of ['alice@web01: ~/src', 'alice@web01:/etc', 'alice@web01', 'alice@web01: make test']) {
        expect(nameFromTitle(kind, title), title).toBe('web01');
      }
    }
    expect(nameFromTitle('ssh', 'root@node-1.example.net:~')).toBe('node-1.example.net');
  });

  it('is in no other title over SSH, which is a program’s', () => {
    for (const title of ['', 'vim', 'notes.md (~/src) - VIM', '~/src', 'ssh alice@web01', 'git@host/path']) {
      expect(nameFromTitle('ssh', title), title).toBeUndefined();
    }
  });

  it('is taken back by an empty title over Telnet, and not given by UNetLab’s placeholder', () => {
    expect(nameFromTitle('telnet', '')).toBe('');
    expect(nameFromTitle('telnet', ' \t')).toBe('');
    expect(nameFromTitle('telnet', 'Terminal Server')).toBeUndefined();
  });

  it('is one line without invisible characters, of a length that can be shown', () => {
    expect(plainProgramTitle('  R3\r\n‮gnp.exe​ ')).toBe('R3 gnp.exe');
    expect(plainProgramTitle('😀'.repeat(5000))).toBe('😀'.repeat(MAX_PROGRAM_TITLE_LENGTH));
  });
});

describe('following the titles of a terminal', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function terminal() {
    let listener: ((title: string) => void) | undefined;
    const seen: string[] = [];
    const tracker = attachProgramTitle(
      {
        onTitleChange: (next: (title: string) => void) => {
          listener = next;
          return { dispose: () => (listener = undefined) };
        },
      },
      (title) => seen.push(title),
    );
    return { set: (title: string) => listener?.(title), seen, tracker };
  }

  it('reports the last of several at a time, also when they never stop', () => {
    const { set, seen } = terminal();
    set('a');
    set('b');
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(PROGRAM_TITLE_INTERVAL_MS);
    expect(seen).toEqual(['b']);
    for (let i = 0; i < 100; i += 1) {
      set(`busy ${i}`);
      vi.advanceTimersByTime(PROGRAM_TITLE_INTERVAL_MS / 10);
    }
    expect(seen.length).toBeGreaterThan(5);
    expect(seen.length).toBeLessThan(14);
  });

  it('drops what a session that is gone left behind', () => {
    const { set, seen, tracker } = terminal();
    set('R3');
    tracker.reset();
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual([]);
    set('R4');
    tracker.dispose();
    set('R5');
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual([]);
  });
});
