import { describe, expect, it } from 'vitest';
import { parseProgramStatus } from '../../../client/src/terminal/program-status.js';
import { liveStatusReports } from '../../../server/src/rex/program-status.js';

/** The reports in a piece of output, as a window's parser takes them. */
function read(output: string) {
  // oxlint-disable-next-line no-control-regex
  return [...output.matchAll(/\x1b\]7501;([^\x1b]*)\x1b\\/g)].map((match) => parseProgramStatus(match[1]!));
}

describe('what a Rex server knows of the programs in a terminal, written for a window', () => {
  it('reads back as the records the programs reported', () => {
    const output = liveStatusReports([
      {
        id: 'review/tests',
        state: 'blocked',
        kind: 'permission',
        app: 'make',
        effective_app: 'runner',
        title: 'Tests · ünïcode',
        msg: 'Run the tests?',
        updated_at: '2026-01-01T10:00:05Z',
      },
      { id: 'build', state: 'working', progress: 40, app: 'make', updated_at: '2026-01-01T10:00:01Z' },
      { state: 'blocked', kind: 'auth', updated_at: '2026-01-01T10:00:09Z' },
    ]);
    expect(read(output)).toEqual([
      { type: 'report', record: { id: 'build', state: 'working', progress: 40, app: 'make' } },
      {
        type: 'report',
        record: {
          id: 'review/tests',
          state: 'blocked',
          kind: 'permission',
          app: 'runner',
          title: 'Tests · ünïcode',
          msg: 'Run the tests?',
        },
      },
      { type: 'report', record: { id: '', state: 'blocked', kind: 'auth' } },
    ]);
  });

  it('tells only what is going on now', () => {
    const output = liveStatusReports([
      { id: 'a', state: 'done', title: 'Built' },
      { id: 'b', state: 'error', title: 'Failed' },
      { id: 'c', state: 'idle' },
      { id: 'd', state: 'working' },
      { id: 'e', state: 'made-up' },
      { id: 'f' },
    ]);
    expect(read(output)).toEqual([{ type: 'report', record: { id: 'd', state: 'working' } }]);
    expect(liveStatusReports(null)).toBe('');
    expect(liveStatusReports(undefined)).toBe('');
    expect(liveStatusReports([])).toBe('');
  });

  it('writes nothing a window would not take, whatever the server holds', () => {
    const long = 'é'.repeat(3000);
    const output = liveStatusReports([
      { id: 'ok', state: 'blocked', kind: 'made-up', app: 'two words', progress: 140, title: long, msg: long },
      { id: 'no good id', state: 'working' },
      { id: 'x'.repeat(200), state: 'working' },
      { id: 'esc', state: 'working', title: 'a\x1b]0;b\x07c\x9d', msg: '\n\n' },
    ]);
    const records = read(output);
    // Every report that was written is one the window reads: none is dropped as malformed.
    expect(records).toHaveLength(2);
    expect(records.every((record) => record?.type === 'report')).toBe(true);
    const [ok, esc] = records as Array<{ record: { id: string; title?: string; msg?: string; kind?: string; app?: string; progress?: number } }>;
    expect(ok!.record).toMatchObject({ id: 'ok' });
    expect(ok!.record.kind).toBeUndefined();
    expect(ok!.record.app).toBeUndefined();
    expect(ok!.record.progress).toBeUndefined();
    // Cut between characters, within what a window accepts.
    expect(ok!.record.title).toBe('é'.repeat(96));
    expect(ok!.record.msg).toBe('é'.repeat(1024));
    expect(esc!.record).toEqual({ id: 'esc', state: 'working', title: 'a ]0;b c' });
    // oxlint-disable-next-line no-control-regex
    expect(output.replace(/\x1b\]7501;[A-Za-z0-9_.+/=:,-]*\x1b\\/g, '')).toBe('');
  });
});
