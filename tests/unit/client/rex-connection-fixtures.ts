import { resetTabs } from './reset-tabs.js';
import { afterEach, beforeEach, vi } from 'vitest';
import type { RexEnvironment, RexSession, RexTerminal, SshProfile } from '@muxus/shared';
import { DialError, dialProfile, type DialHandlers } from '../../../client/src/api/dial.js';
import { apiFetch } from '../../../client/src/api/http.js';
import { setWindowPromptHost, type WindowPrompt } from '../../../client/src/dial-prompts.js';
import {
  keptConnectionKeys,
  releaseKeptConnection,
  setEnvironmentDialHandlers,
} from '../../../client/src/environments.js';
import { useEnvironmentsStore, type EnvironmentHost } from '../../../client/src/state/environments.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { useRexHostsStore } from '../../../client/src/state/rex-hosts.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { useToastStore } from '../../../client/src/state/toast.js';

vi.mock('../../../client/src/api/http.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../client/src/api/http.js')>()),
  apiFetch: vi.fn(),
}));
vi.mock('../../../client/src/api/dial.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../client/src/api/dial.js')>()),
  dialProfile: vi.fn(),
}));
export const apiFetchMock = vi.mocked(apiFetch);
export const dialMock = vi.mocked(dialProfile);

/** One login the code under test started, to be let through or turned away by the test. */
interface Dial {
  profile: SshProfile;
  handlers: DialHandlers;
  quiet: boolean;
  connId: string;
  closed: boolean;
  /** The login got through. */
  reach(): void;
  fail(error: Error): void;
  /** The connection went away by itself afterwards. */
  drop(): void;
}
export let dials: Dial[] = [];
/** Whether a login given up on from this side ends there, as the real one does. */
let abortEnds = true;
export function ignoreAbort(): void {
  abortEnds = false;
}
/** What reading Rex over a connection answers, by connection id; `local` is this computer. */
export let readings = new Map<string, unknown>();

export const LOCAL: EnvironmentHost = { key: 'local', label: 'This computer' };

// The module keeps what it knows of a host for the run, so every test gets hosts of its own.
export let run = 0;
export const host = (name: string, extra: Partial<EnvironmentHost> = {}): EnvironmentHost => ({
  key: `config:${name}-${run}`,
  label: `${name}-${run}`,
  profile: { kind: 'ssh', target: `${name}-${run}`, useConfig: true } as SshProfile,
  ...extra,
});

export const terminal = (id: string, extra: Partial<RexTerminal> = {}): RexTerminal => ({ id: `block:${id}`, label: 'shell', ...extra });
export const session = (id: string, label = id, terminals: RexTerminal[] = [terminal(`${id}-a`)]): RexSession => ({
  id: `session:${id}`,
  label,
  windows: [{ id: `window:${id}`, label: 'w', terminals, layout: { terminal: terminals[0]!.id } }],
});
export const rexOf = (sessions: RexSession[]): RexEnvironment => ({ kind: 'rex', running: true, sessions });

export const rex = () => useRexHostsStore.getState();
export const link = (target: EnvironmentHost) => rex().links[target.key];
export const tabs = () => useTabsStore.getState().tabs;
export const toast = () => useToastStore.getState().toast;
export const flush = async () => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
};
/** The sidebar lists the host: it was read in an earlier run. */
export const listed = (target: EnvironmentHost, sessions: RexSession[] = [session('work')]) => rex().remember(target, { rex: rexOf(sessions) });
/** A tab with a connection of its own to the host. */
export function connectedTab(target: EnvironmentHost, connId: string): string {
  const id = useTabsStore.getState().open(target.profile!, target.label);
  useTabsStore.getState().update(id, { status: 'connected', connId });
  return id;
}

/** The window's prompts, answered by the test. */
export function promptHost(): WindowPrompt[] {
  const shown: WindowPrompt[] = [];
  setWindowPromptHost((prompt) => {
    shown.push(prompt);
    return () => shown.splice(shown.indexOf(prompt), 1);
  });
  return shown;
}
export const PASSWORD = { name: 'Sign in', instructions: '', prompts: [{ prompt: 'Password:', echo: false }] } as never;

beforeEach(() => {
  run += 1;
  dials = [];
  abortEnds = true;
  readings = new Map();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T10:00:00Z'));
  dialMock.mockReset();
  dialMock.mockImplementation(
    (profile, handlers, signal, options) =>
      new Promise((resolve, reject) => {
        const dial: Dial = {
          profile,
          handlers,
          quiet: options?.quiet === true,
          connId: `conn-${run}-${dials.length + 1}`,
          closed: false,
          reach: () =>
            resolve({
              connId: dial.connId,
              close: () => {
                dial.closed = true;
              },
            }),
          fail: reject,
          drop: () => handlers.onClosed?.('connection lost'),
        };
        dials.push(dial);
        if (abortEnds) signal?.addEventListener('abort', () => reject(new DialError('cancelled', false, true)), { once: true });
      }),
  );
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation((path: string) => {
    const match = /^\/api\/environments\/(?:(local)|ssh\/([^/]+))\/sessions(?:\?fresh=1)?$/.exec(path);
    if (!match) return Promise.resolve({});
    const answer = readings.get(match[1] ?? decodeURIComponent(match[2]!)) ?? {};
    // What the host's Rex says; its tmux is asked in the same reading and is not there.
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve({ rex: answer, tmux: {} });
  });
  resetTabs();
  useEnvironmentsStore.setState({ entries: {}, order: [] });
  useRexHostsStore.setState({ hosts: {}, order: [], collapsed: [], links: {} });
  useToastStore.setState({ toast: null });
  usePrefsStore.setState({ rexStayConnected: true });
});

afterEach(() => {
  for (const key of keptConnectionKeys()) releaseKeptConnection(key);
  setEnvironmentDialHandlers(undefined);
  setWindowPromptHost(undefined);
  vi.useRealTimers();
});
