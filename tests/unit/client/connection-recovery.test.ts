import { describe, expect, it } from 'vitest';
import {
  AUTO_RECONNECT_DELAYS_MS,
  autoReconnectDelayMs,
  autoReconnectNotice,
  canDiagnoseConnection,
  closesTabOnExit,
  CONNECTION_INTERRUPTION_GRACE_MS,
  connectionFailureReason,
  isDiagnoseKey,
  reattachCommand,
  reconnectPrompt,
  recoveryWords,
  sessionEndHeading,
  rendererReattachDelayMs,
  RENDERER_REATTACH_DELAYS_MS,
  shouldDelayConnectionLost,
  shouldWaitForTerminalOutput,
  terminalNotice,
  terminalText,
  type AutoReconnectInput,
  type CloseOnExitInput,
} from '../../../client/src/connection-recovery.js';

describe('connection failure presentation', () => {
  it('prefers the specific server reason', () => {
    expect(
      connectionFailureReason(
        {
          op: 'exit',
          reason: 'failed',
          message: 'jump host could not reach router.internal:22',
        },
        { code: 1011 },
      ),
    ).toBe('jump host could not reach router.internal:22');
  });

  it('explains normal, nonzero, and abnormal socket closes', () => {
    expect(
      connectionFailureReason({ op: 'exit', reason: 'completed', code: 0 }, { code: 1000 }),
    ).toBe('The shell exited normally.');
    expect(
      connectionFailureReason({ op: 'exit', reason: 'completed', code: 127 }, { code: 1000 }),
    ).toBe('The shell exited with status 127.');
    expect(connectionFailureReason(undefined, { code: 1006 })).toBe(
      'The connection to the Muxus backend was interrupted.',
    );
  });

  it('strips terminal control input from server error text', () => {
    expect(terminalNotice('bad\u001b[31m\r\nnews')).toBe('bad news');
    expect(terminalNotice('\r\nbye\u009bc \n\u009d52;c;eA==\u009cnow\u0085')).toBe('bye now');
    expect(terminalNotice('naïve ü ✓')).toBe('naïve ü ✓');
  });

  it('keeps the lines of a banner and nothing that controls the terminal', () => {
    expect(terminalText('Authorized use only\nline 2\r\n\n\r\tGrüße ✓')).toBe(
      'Authorized use only\r\nline 2\r\n\r\n\tGrüße ✓',
    );
    expect(terminalText('a\u001b]52;c;cHduZWQ=\u0007b\u001b]52;c;eA==\u001b\\c\u009d52;c;eA==\u009cd')).toBe('abcd');
    expect(terminalText('\u001b]8;;https://example.test\u001b\\label\u001b]8;;\u001b\\')).toBe('label');
    expect(terminalText('\u001b[1;31mred\u001b(B\u001b[m\u007f\u0000\u0008 \u001bP$qm\u001b\\\u009b6nend')).toBe('red end');
    // Neither cut-off sequences nor ones that removing another would complete.
    expect(terminalText('a\u001b]52;c;eA==\nb\u001b')).toBe('a52;c;eA==\r\nb');
    expect(terminalText('\u001b\u001b[m[6n')).toBe('[6n');
  });

  it('cleans a long hostile banner in no time', () => {
    const started = performance.now();
    for (const start of ['\u001b]', '\u009d', '\u001b[', '\u001b[1 ', '\u009b']) terminalText(start.repeat(100_000));
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('uses a passive grace period only after a live session is interrupted', () => {
    expect(CONNECTION_INTERRUPTION_GRACE_MS).toBe(5_000);
    expect(
      shouldDelayConnectionLost(
        { op: 'exit', reason: 'disconnected', message: 'transport closed' },
        true,
      ),
    ).toBe(true);
    expect(shouldDelayConnectionLost(undefined, true)).toBe(true);
    expect(shouldDelayConnectionLost({ op: 'exit', reason: 'failed' }, false)).toBe(false);
    expect(shouldDelayConnectionLost({ op: 'exit', reason: 'completed' }, true)).toBe(false);
  });

  it('keeps SSH yellow until terminal output passively confirms responsiveness', () => {
    expect(shouldWaitForTerminalOutput('ssh', false)).toBe(true);
    expect(shouldWaitForTerminalOutput('ssh', true)).toBe(false);
    expect(shouldWaitForTerminalOutput('local', false)).toBe(false);
    expect(shouldWaitForTerminalOutput('telnet', false)).toBe(false);
    expect(shouldWaitForTerminalOutput('serial', false)).toBe(false);
  });
});

describe('automatic reconnection', () => {
  const drop = (overrides: Partial<AutoReconnectInput> = {}): AutoReconnectInput => ({
    enabled: true,
    profileKind: 'ssh',
    reason: 'disconnected',
    attempts: 0,
    sawAuthPrompt: false,
    ...overrides,
  });

  it('redials a dropped remote session with growing delays until the budget runs out', () => {
    expect(autoReconnectDelayMs(drop())).toBe(2_000);
    expect(autoReconnectDelayMs(drop({ attempts: 1 }))).toBe(5_000);
    expect(autoReconnectDelayMs(drop({ attempts: 2 }))).toBe(15_000);
    expect(autoReconnectDelayMs(drop({ attempts: AUTO_RECONNECT_DELAYS_MS.length }))).toBeUndefined();
  });

  it('never dials on its own when disabled, local, or exited normally', () => {
    expect(autoReconnectDelayMs(drop({ enabled: false }))).toBeUndefined();
    expect(autoReconnectDelayMs(drop({ profileKind: 'local' }))).toBeUndefined();
    expect(autoReconnectDelayMs(drop({ reason: 'completed' }))).toBeUndefined();
  });

  it('continues a chain through failed dials but never starts one from a failure', () => {
    expect(autoReconnectDelayMs(drop({ reason: 'failed' }))).toBeUndefined();
    expect(autoReconnectDelayMs(drop({ reason: 'failed', attempts: 1 }))).toBe(5_000);
    expect(
      autoReconnectDelayMs(drop({ reason: 'failed', attempts: 1, sawAuthPrompt: true })),
    ).toBeUndefined();
  });

  it('still redials after a drop when auth was interactive', () => {
    expect(autoReconnectDelayMs(drop({ sawAuthPrompt: true }))).toBe(2_000);
  });
});

describe('closing the tab when the shell exits', () => {
  const ended = (overrides: Partial<CloseOnExitInput> = {}): CloseOnExitInput => ({
    enabled: true,
    profileKind: 'local',
    pinned: false,
    exit: { op: 'exit', code: 0, reason: 'completed' },
    ...overrides,
  });

  it('closes a local, SSH or Telnet tab whose shell exited with status 0', () => {
    expect(closesTabOnExit(ended())).toBe(true);
    expect(closesTabOnExit(ended({ profileKind: 'ssh' }))).toBe(true);
    // Telnet reports no status: the remote end closing the connection is the exit.
    expect(
      closesTabOnExit(ended({ profileKind: 'telnet', exit: { op: 'exit', reason: 'completed' } })),
    ).toBe(true);
  });

  it('keeps the tab while the preference is off', () => {
    expect(closesTabOnExit(ended({ enabled: false }))).toBe(false);
  });

  it('keeps the tab for a non-zero status, a failure or a lost connection', () => {
    expect(closesTabOnExit(ended({ exit: { op: 'exit', code: 1, reason: 'completed' } }))).toBe(false);
    expect(closesTabOnExit(ended({ exit: { op: 'exit', reason: 'failed' } }))).toBe(false);
    expect(
      closesTabOnExit(ended({ profileKind: 'ssh', exit: { op: 'exit', reason: 'disconnected' } })),
    ).toBe(false);
    // The backend went away without saying how the session ended.
    expect(closesTabOnExit(ended({ exit: undefined }))).toBe(false);
  });

  it('keeps serial consoles and pinned tabs', () => {
    expect(
      closesTabOnExit(ended({ profileKind: 'serial', exit: { op: 'exit', reason: 'completed' } })),
    ).toBe(false);
    expect(closesTabOnExit(ended({ pinned: true }))).toBe(false);
  });
});

describe('the clickable words of a reconnect line', () => {
  const words = (line: string) =>
    recoveryWords(line).map(({ action, hint, start, end }) => [action, line.slice(start, end), hint]);
  const diagnose = 'Click to diagnose the connection';

  it('are found in every wording of the line', () => {
    expect(words(reconnectPrompt(true, 'ssh'))).toEqual([
      ['diagnose', 'Press D to diagnose the connection', diagnose],
      ['reconnect', 'any other key to reconnect', 'Click to reconnect'],
    ]);
    expect(words(reconnectPrompt(false))).toEqual([
      ['reconnect', 'Press any key to reconnect', 'Click to reconnect'],
    ]);
    expect(words(reconnectPrompt(false, 'local'))).toEqual([
      ['reconnect', 'Press any key to start it again', 'Click to start it again'],
    ]);
    expect(words(autoReconnectNotice(2_000, 1, true))).toEqual([
      ['diagnose', 'D diagnoses', diagnose],
      ['reconnect', 'any other key reconnects now', 'Click to reconnect'],
    ]);
    expect(words(autoReconnectNotice(2_000, 1, false))).toEqual([
      ['reconnect', 'any other key reconnects now', 'Click to reconnect'],
    ]);
    expect(words(`Automatic reconnect disabled. ${reconnectPrompt(false)}`)).toEqual([
      ['reconnect', 'Press any key to reconnect', 'Click to reconnect'],
    ]);
  });

  it('are not found in other output', () => {
    expect(words('[connection lost: The remote connection closed unexpectedly.]')).toEqual([]);
    expect(words('Checking the connection …')).toEqual([]);
    expect(words('the device will reconnect')).toEqual([]);
  });
});

describe('renderer reattachment', () => {
  it('retries a stable backend terminal before opening a replacement shell', () => {
    expect(
      RENDERER_REATTACH_DELAYS_MS.map((_delay, attempts) =>
        rendererReattachDelayMs(attempts),
      ),
    ).toEqual(RENDERER_REATTACH_DELAYS_MS);
    expect(rendererReattachDelayMs(RENDERER_REATTACH_DELAYS_MS.length)).toBeUndefined();
  });
});

describe('multiplexer reattachment', () => {
  it('attaches an existing tmux session or creates one', () => {
    const command = reattachCommand('tmux');
    expect(command).toContain('tmux attach-session');
    expect(command).toContain('tmux new-session');
    expect(command.endsWith('\r')).toBe(true);
  });

  it('uses screen reattachment mode', () => {
    expect(reattachCommand('screen')).toContain('screen -xRR');
  });
});


describe('connection diagnostics key', () => {
  it('is offered for network sessions that failed or dropped', () => {
    expect(canDiagnoseConnection('ssh', 'failed')).toBe(true);
    expect(canDiagnoseConnection('telnet', 'disconnected')).toBe(true);
    expect(canDiagnoseConnection('ssh', 'completed')).toBe(false);
    expect(canDiagnoseConnection('local', 'failed')).toBe(false);
    expect(canDiagnoseConnection('serial', 'failed')).toBe(false);
  });

  it('answers to D in either case only', () => {
    expect(isDiagnoseKey('d')).toBe(true);
    expect(isDiagnoseKey('D')).toBe(true);
    expect(isDiagnoseKey('\x04')).toBe(false);
    expect(isDiagnoseKey('dd')).toBe(false);
  });

  it('speaks of starting a local shell, not of connecting to it', () => {
    expect(sessionEndHeading('local', 'failed', false)).toBe('could not start');
    expect(sessionEndHeading('local', 'disconnected', true)).toBe('connection lost');
    expect(sessionEndHeading('local', 'completed', true)).toBe('session ended');
    expect(reconnectPrompt(false, 'local')).toBe('Press any key to start it again');
    expect(reconnectPrompt(false, 'serial')).toBe('Press any key to reconnect');
  });

  it('calls a connection lost only once there was one', () => {
    expect(sessionEndHeading('ssh', 'failed', false)).toBe('could not connect');
    expect(sessionEndHeading('telnet', 'failed', true)).toBe('connection lost');
    expect(sessionEndHeading('ssh', 'disconnected', true)).toBe('connection lost');
  });

  it('names the key in the prompts that offer it', () => {
    expect(reconnectPrompt(false)).toBe('Press any key to reconnect');
    expect(reconnectPrompt(true)).toBe(
      'Press D to diagnose the connection, any other key to reconnect',
    );
    expect(autoReconnectNotice(2_000, 1, false)).toBe(
      `Reconnecting in 2s (attempt 1 of ${AUTO_RECONNECT_DELAYS_MS.length}) — Ctrl+C stops, any other key reconnects now`,
    );
    expect(autoReconnectNotice(5_000, 2, true)).toBe(
      `Reconnecting in 5s (attempt 2 of ${AUTO_RECONNECT_DELAYS_MS.length}) — D diagnoses, Ctrl+C stops, any other key reconnects now`,
    );
  });
});
