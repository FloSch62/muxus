import { afterEach, describe, expect, it, vi } from 'vitest';
import { MuxusDatabase } from '../../../server/src/persistence/database.js';
import {
  SessionRecorder,
  sessionProfileIdentity,
} from '../../../server/src/session-logging/session-recorder.js';
import { TerminalTextNormalizer } from '../../../server/src/session-logging/terminal-text-normalizer.js';
import { SessionHistoryStore } from '../../../server/src/session-logging/history-store.js';

let database: MuxusDatabase | undefined;
let history: SessionHistoryStore | undefined;

afterEach(async () => {
  await history?.close();
  history = undefined;
  database?.close();
  database = undefined;
});

describe('SessionRecorder', () => {
  it('persists line times through delayed snapshots and coalesced batches', async () => {
    database = new MuxusDatabase(':memory:');
    history = await openHistory(database);
    const recorder = SessionRecorder.start(database, history, { warn: vi.fn() } as never, { kind: 'local' });
    recorder.setState({ enabled: true });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-09-24T10:00:00.000Z'));
      recorder.output('one\r\ntwo\r\nthree\r\nfour\r\nfive\r\n');
      vi.setSystemTime(new Date('2026-09-24T10:00:05.000Z'));
      recorder.output('six\r\n');
      vi.setSystemTime(new Date('2026-09-24T11:00:00.000Z'));
      recorder.end('completed');
    } finally {
      vi.useRealTimers();
    }
    const detail = (await history.sessionLog(recorder.state.sessionId!))!;
    const output = detail.events.filter((event) => event.direction === 'output');
    expect(output.map((event) => event.text).join('')).toBe('one\ntwo\nthree\nfour\nfive\nsix\n');
    expect(output.flatMap((event) => event.lineTimestamps!.map((stamp) => stamp.recordedAt)))
      .toEqual([...Array(5).fill('2026-09-24T10:00:00.000Z'), '2026-09-24T10:00:05.000Z']);
    expect(output[0]!.lineTimestamps?.map((stamp) => stamp.offset)).toEqual([0, 4]);
  });

  it('keeps receive times across redraws, split UTF-8 and delayed drains', () => {
    const normalizer = new TerminalTextNormalizer();
    normalizer.write(Buffer.from('prompt> '), '2026-09-24T10:00:00.000Z');
    normalizer.write(Buffer.from('status\r\nloading 1%'), '2026-09-24T10:00:02.000Z');
    normalizer.write(Buffer.from('\r\x1b[2Kready\r\n'), '2026-09-24T10:00:03.000Z');
    const unicode = Buffer.from('✓');
    normalizer.write(unicode.subarray(0, 1), '2026-09-24T10:00:04.000Z');
    normalizer.write(unicode.subarray(1), '2026-09-24T10:00:05.000Z');
    expect(normalizer.finish()).toBe('prompt> status\nready\n✓');
    expect(normalizer.takeLineTimestamps()).toEqual([
      { offset: 0, recordedAt: '2026-09-24T10:00:02.000Z' },
      { offset: 15, recordedAt: '2026-09-24T10:00:03.000Z' },
      { offset: 21, recordedAt: '2026-09-24T10:00:05.000Z' },
    ]);
  });

  it('does not create a session log until logging is explicitly enabled', async () => {
    database = new MuxusDatabase(':memory:');
    history = await openHistory(database);
    const recorder = SessionRecorder.start(
      database,
      history,
      { warn: vi.fn() } as never,
      { kind: 'ssh', target: 'production' },
      'Production',
    );

    recorder.output(Buffer.from('must not be retained\r\n'));
    recorder.end('completed');

    expect(recorder.state).toMatchObject({
      enabled: false,
      paused: false,
      captureInput: false,
    });
    expect(recorder.state.sessionId).toBeUndefined();
    expect((await history.sessionHistory({ query: '', limit: 20 })).sessions).toEqual([]);
  });

  it('starts and stops distinct history sessions without interrupting the terminal', async () => {
    database = new MuxusDatabase(':memory:');
    history = await openHistory(database);
    const recorder = SessionRecorder.start(
      database,
      history,
      { warn: vi.fn() } as never,
      { kind: 'ssh', target: 'production' },
      'Production',
    );

    recorder.output(Buffer.from('before logging\r\n'));
    recorder.setState({ enabled: true });
    const firstSessionId = recorder.state.sessionId!;
    recorder.output(Buffer.from('first recording\r\n'));
    recorder.setState({ enabled: false });
    recorder.output(Buffer.from('between recordings\r\n'));
    recorder.setState({ enabled: true });
    const secondSessionId = recorder.state.sessionId!;
    recorder.output(Buffer.from('second recording\r\n'));
    recorder.end('completed');

    expect(firstSessionId).not.toBe(secondSessionId);
    const firstTranscript = (await history.sessionLog(firstSessionId))!.events
      .map((event) => event.text)
      .join('');
    const secondTranscript = (await history.sessionLog(secondSessionId))!.events
      .map((event) => event.text)
      .join('');
    expect(firstTranscript).toContain('first recording\n');
    expect(firstTranscript).toContain('Session logging stopped.');
    expect(firstTranscript).not.toContain('before logging');
    expect(firstTranscript).not.toContain('between recordings');
    expect(secondTranscript).toContain('second recording\n');
    expect(secondTranscript).not.toContain('between recordings');
  });

  it('renames the active record when the tab is renamed', async () => {
    database = new MuxusDatabase(':memory:');
    history = await openHistory(database);
    const recorder = SessionRecorder.start(
      database,
      history,
      { warn: vi.fn() } as never,
      { kind: 'ssh', target: 'production' },
      'Production',
    );

    recorder.setState({ enabled: true });
    const firstSessionId = recorder.state.sessionId!;
    recorder.setTitle('Pre-change');
    expect((await history.sessionLog(firstSessionId))?.title).toBe('Pre-change');

    // A stopped record keeps its title; the next one starts with the new one.
    recorder.setState({ enabled: false });
    recorder.setTitle('Post-change');
    recorder.setState({ enabled: true });
    const secondSessionId = recorder.state.sessionId!;
    expect((await history.sessionLog(firstSessionId))?.title).toBe('Pre-change');
    expect((await history.sessionLog(secondSessionId))?.title).toBe('Post-change');

    // A blank title falls back to the host, and nothing changes after the end.
    recorder.setTitle('   ');
    expect((await history.sessionLog(secondSessionId))?.title).toBe('production');
    recorder.end('completed');
    recorder.setTitle('After the session');
    expect((await history.sessionLog(secondSessionId))?.title).toBe('production');
  });

  it('suppresses input by default and honors pause/resume at runtime', async () => {
    database = new MuxusDatabase(':memory:');
    history = await openHistory(database);
    database.saveSessionLoggingPolicy('ssh:production', {
      enabled: true,
      captureInput: false,
      maxPartBytes: 5 * 1024 * 1024,
      maxParts: 10,
    });
    const recorder = SessionRecorder.start(
      database,
      history,
      { warn: vi.fn() } as never,
      { kind: 'ssh', target: 'production' },
      'Production',
    );

    recorder.input(Buffer.from('secret-token'));
    recorder.output(Buffer.from('\x1b[31mvisible error\x1b[0m\r\n'));
    recorder.setState({ paused: true });
    recorder.output(Buffer.from('not retained'));
    recorder.setState({ paused: false, captureInput: true });
    recorder.input(Buffer.from('safe-command\n'));
    recorder.end('completed');

    const detail = (await history.sessionLog(recorder.state.sessionId!))!;
    const transcript = detail.events.map((event) => event.text).join('');
    expect(transcript).toContain('visible error\n');
    expect(transcript).toContain('Session logging paused.');
    expect(transcript).toContain('Session logging resumed.');
    expect(transcript).toContain('safe-command\n');
    expect(transcript).not.toContain('secret-token');
    expect(transcript).not.toContain('not retained');
    expect(detail.status).toBe('completed');
    expect(detail.captureInput).toBe(true);
  });

  it('assigns stable policy keys to saved and ad-hoc hosts', () => {
    expect(sessionProfileIdentity({ kind: 'ssh', target: 'edge' }).profileKey)
      .toBe('ssh:edge');
    expect(sessionProfileIdentity({
      kind: 'ssh',
      profileId: 'saved-ssh-1',
      target: 'edge.example.test',
      useConfig: false,
    }).profileKey).toBe('profile:saved-ssh-1');
    expect(sessionProfileIdentity({
      kind: 'telnet',
      profileId: 'saved-1',
      host: 'router',
      port: 23,
    }).profileKey).toBe('profile:saved-1');
    expect(sessionProfileIdentity({
      kind: 'serial',
      path: '/dev/ttyUSB0',
      baudRate: 115200,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      flowControl: 'none',
    }).profileKey).toBe('serial:/dev/ttyUSB0');
    expect(sessionProfileIdentity({ kind: 'local' }).profileKey).toBe('local');
  });
});

function openHistory(database: MuxusDatabase): Promise<SessionHistoryStore> {
  return SessionHistoryStore.open({
    settings: database.sessionHistorySettings(),
  });
}

/** The transcript of output read in these chunks, and where its timed lines start. */
function normalized(chunks: readonly Buffer[]): { transcript: string; lineOffsets: number[] } {
  const normalizer = new TerminalTextNormalizer();
  let transcript = '';
  const lineOffsets: number[] = [];
  const take = (text: string) => {
    for (const stamp of normalizer.takeLineTimestamps()) lineOffsets.push(transcript.length + stamp.offset);
    transcript += text;
  };
  for (const chunk of chunks) take(normalizer.write(chunk, '2026-09-24T10:00:00.000Z'));
  take(normalizer.finish());
  return { transcript, lineOffsets };
}

function expectSameHoweverSplit(output: string): void {
  const bytes = Buffer.from(output);
  const whole = normalized([bytes]);
  for (let cut = 1; cut < bytes.length; cut += 1) {
    expect(normalized([bytes.subarray(0, cut), bytes.subarray(cut)])).toEqual(whole);
  }
  expect(normalized([...bytes].map((byte) => Buffer.from([byte])))).toEqual(whole);
}

const LONG_LINE = 'x'.repeat(1024 * 1024);

describe('TerminalTextNormalizer', () => {
  it('strips split ANSI/OSC payloads while preserving readable line breaks', () => {
    const normalizer = new TerminalTextNormalizer();
    const chunks = [
      normalizer.write(Buffer.from('one\r\n\x1b[31')),
      normalizer.write(Buffer.from('mred\x1b[0m \x1b]0;sec')),
      normalizer.write(Buffer.from('ret title\x07two\r\nthree')),
      normalizer.finish(),
    ];
    expect(chunks.join('')).toBe('one\nred two\nthree');
  });

  it('keeps only the visible zsh command when prompts and partial-line markers redraw', () => {
    const normalizer = new TerminalTextNormalizer();
    const chunks = [
      normalizer.write(Buffer.from('~          14:10:57\r\n❯ lll')),
      normalizer.write(Buffer.from('\r\x1b[K❯ ll\r\ntotal 271M\r\n')),
      normalizer.write(Buffer.from('%                 \r')),
      normalizer.write(Buffer.from('~          14:10:59\r\n❯ ppwd')),
      normalizer.write(Buffer.from('\r\x1b[K❯ pwd\r\n/home/flschwar\r\n')),
      normalizer.finish(),
    ];
    const transcript = chunks.join('');

    expect(transcript).toBe(
      '~          14:10:57\n' +
      '❯ ll\n' +
      'total 271M\n' +
      '~          14:10:59\n' +
      '❯ pwd\n' +
      '/home/flschwar\n',
    );
    expect(transcript).not.toContain('lll');
    expect(transcript).not.toContain('ppwd');
    expect(transcript).not.toContain('%');
  });

  it('copies runs of text over, past and between other characters as a screen would', () => {
    for (const [output, transcript] of [
      ['\x1b]0;title\x07\x1b[1;31;40;4mred\x1b[0m plain\r\n', 'red plain\n'],
      ['abcdef\rXY\r\n', 'XYcdef\n'],
      ['ab\x7fcd\ta\x1b[5Cb\r\n', 'abcd    a     b\n'],
      ['naïve café — 日本語 🎉!\x1b[2D?\r\n', 'naïve café — 日本語 ?!\n'],
      ['\x1bP1$r0m\x1b\\after dcs\x1b[2 q\r\n', 'after dcs\n'],
      ['12345\x1b[3D\x1b[P\x1b[@-\x1b[X\r\n', '12- 5\n'],
      ['abc\x1b[2Gx\x1b[5`y\x1b[sz\x1b[u!\r\n', 'axc y!\n'],
      ['top\r\nbottom\x1b[A\rT\x1b[B\rB\r\n', 'Top\nBottom\n'],
      ['one\r\ntwo\x1b[F1\x1b[E2\r\n', '1ne\n2wo\n'],
      ['ab\r\ncd\x1b[1;2HX\x1b[2dY\x1b[fZ', 'ZX\ncdY'],
      ['ab\r\ncd\x1b[A\x1b[Jx\r\n', 'abx\n'],
      ['prompt$   \r\n', 'prompt$\n'],
    ] as const) {
      expect(normalized([Buffer.from(output)]).transcript).toBe(transcript);
      expectSameHoweverSplit(output);
    }
  });

  it('edits inside, behind and at the end of a row as a screen would', () => {
    for (const [output, transcript] of [
      ['\r\nabc\b \b\b \bd\r\n', '\nad\n'],
      ['abc\x1b[1K\r\nabc\x1b[2D\x1b[1Kz\r\n', '\n zc\n'],
      ['abc\x1b[3C\x1b[2@x\r\n', 'abc   x\n'],
      ['abcdef\r\x1b[2C\x1b[K12\r\n', 'ab12\n'],
      ['abcdef\rghijkl\rmnopqrst\r\n', 'mnopqrst\n'],
      ['a🎉b\r\tc\r\n', '        c\n'],
      ['a🎉b\rxy\x1b[Kz🎉\r\n', 'xyz🎉\n'],
      ['ab\x1b[5C日本\x1b[4DX\r\n', 'ab   X 日本\n'],
      ['abc\x1b[9X\x1b[9P\x1b[2D\x1b[9X!\r\n', 'a!\n'],
      ['tail   \x1b[Kx \t \r\n', 'tail   x\n'],
      ['one\r\ntwo\r\nthree\x1b[2;2H\x1b[1Jz\x1b[4;1Hend', '\n zo\nthree\nend'],
      ['\x1b7one\r\ntwo\x1b8ONE!\x1b[2B\r\n', 'ONE!\ntwo\n'],
      ['old screen\x1b[2Jnew\x1bcnewer\r\n', 'old screennewer\n'],
    ] as const) {
      expect(normalized([Buffer.from(output)]).transcript).toBe(transcript);
      expectSameHoweverSplit(output);
    }
    const line = 'x'.repeat(5000);
    expect(normalized([Buffer.from(`${line}\rab\x1b[4998C\x1b[Kc\x1b[2D\x1b[K!\r\n`)]).transcript)
      .toBe(`ab${'x'.repeat(4093)}!\n`);
    expect(normalized([Buffer.from(`${line}\r${line}yz\b \b\r\n`)]).transcript).toBe(`${line}y\n`);
  });

  it('dates a line by the last text written to it', () => {
    const normalizer = new TerminalTextNormalizer();
    normalizer.write(Buffer.from('ab'), '2026-09-24T10:00:01.000Z');
    normalizer.write(Buffer.from('c'), '2026-09-24T10:00:02.000Z');
    normalizer.write(Buffer.from('\r\n'), '2026-09-24T10:00:03.000Z');
    expect(normalizer.finish()).toBe('abc\n');
    expect(normalizer.takeLineTimestamps()).toEqual([{ offset: 0, recordedAt: '2026-09-24T10:00:02.000Z' }]);
  });

  it('reads output the same however it is split into chunks', () => {
    for (const output of [
      'one\r\n\x1b[31mred\x1b[0m \x1b]0;secret title\x07two\r\nthree',
      '~          14:10:57\r\n❯ lll\r\x1b[K❯ ll\r\ntotal 271M\r\n%                 \r~          14:10:59\r\n❯ ppwd\r\x1b[K❯ pwd\r\n/home/flschwar\r\n',
      'prompt> status\r\nloading 1%\r\x1b[2Kready\r\n✓',
      'Downloading 10%\rDownloading 100%\r\n',
    ]) {
      expectSameHoweverSplit(output);
    }
  });

  it('reconciles carriage-return progress updates instead of duplicating them', () => {
    const normalizer = new TerminalTextNormalizer();
    normalizer.write(Buffer.from('Downloading 10%\rDownloading 100%\r\n'));

    expect(normalizer.finish()).toBe('Downloading 100%\n');
  });

  it.each(['\x1b[1000000@', '\x1b[1000000C', '\x1b[1000000B', '\x1b[1000000;1000000H'])(
    'keeps the cursor of %j within reach of a screen, whatever count the host sends',
    (sequence) => {
      const normalizer = new TerminalTextNormalizer();
      const transcript = normalizer.write(Buffer.from(`a${sequence}b\r\n`)) + normalizer.finish();
      expect(transcript.length).toBeLessThan(10_000);
    },
  );

  it('holds no more than a piece of a line that never ends, and loses none of it', () => {
    const normalizer = new TerminalTextNormalizer();
    // Ends in a blank, as every piece handed on then does.
    const chunk = Buffer.from(`${'x'.repeat(64 * 1024 - 1)} `);
    let transcript = '';
    for (let index = 0; index < 40; index += 1) transcript += normalizer.write(chunk);
    expect(transcript.length).toBe(2 * 1024 * 1024);
    transcript += normalizer.write(Buffer.from('end\r\n')) + normalizer.finish();
    expect(transcript === `${chunk.toString().repeat(40)}end\n`).toBe(true);
  });

  it.each([
    ['a character of two code units', ['🎉' + LONG_LINE, 'end\r\n']],
    ['the line end in the next chunk', [`${LONG_LINE}x`, '\r\n']],
    ['more blanks than a screen is wide', [LONG_LINE, ' '.repeat(10_000), 'end\r\n']],
    ['a tab after the cut', [`${LONG_LINE}x`, '\tend\r\n']],
  ])('cuts a long line without a trace: %s', (_, chunks) => {
    const read = (parts: string[]) => {
      const normalizer = new TerminalTextNormalizer();
      const text = parts.map((part) => normalizer.write(Buffer.from(part)));
      return { pieces: text.filter(Boolean).length, text: text.join('') + normalizer.finish() };
    };
    const cut = read(chunks);
    expect(cut.pieces).toBeGreaterThan(0);
    const short = read(chunks.map((part) => part.replace(LONG_LINE, '')));
    expect(cut.text.replace(LONG_LINE, '') === short.text).toBe(true);
  });

  it('cuts a long line at the same place however the output is split', () => {
    const start = Array.from({ length: 16 }, () => Buffer.from('x'.repeat(64 * 1024)));
    const rest = '12345678\r\x1b[2Kdone\r\n';
    const whole = normalized([Buffer.from(LONG_LINE + rest)]);
    // The erase reaches back to the cut, and not behind it.
    expect(whole.transcript === `${LONG_LINE}done\n`).toBe(true);
    for (let cut = 0; cut <= rest.length; cut += 1) {
      const split = normalized([...start, Buffer.from(rest.slice(0, cut)), Buffer.from(rest.slice(cut))]);
      expect(split.transcript === whole.transcript).toBe(true);
      expect(split.lineOffsets).toEqual(whole.lineOffsets);
    }
  });

  it('holds only the start of a control sequence that never ends', () => {
    const normalizer = new TerminalTextNormalizer();
    normalizer.write(Buffer.from(`\x1b[${'1'.repeat(10_000)}`));
    expect((normalizer as unknown as { csi: string }).csi).toHaveLength(256);
    normalizer.write(Buffer.from('mshown'));
    expect(normalizer.finish()).toBe('shown');
  });
});
