import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { parseConnectionLink, type SessionProfile } from '@muxus/shared';
import { resolveConnectionLink } from '../../../client/src/command-line-launch.js';
import {
  MAX_REMOTE_TITLE_LENGTH,
  REMOTE_TITLE_INTERVAL_MS,
  applyRemoteTitle,
  attachRemoteTitle,
  followsRemoteTitle,
  remoteTitleText,
} from '../../../client/src/terminal/remote-title.js';
import { tabTitle, useRemoteTitleStore } from '../../../client/src/state/remote-titles.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';

const CONSOLE = { kind: 'telnet', host: '192.0.2.10', port: 32769 } as const;
const CONSOLE_ADDRESS = '192.0.2.10:32769';

function resetTabs() {
  useRemoteTitleStore.setState({ byTab: {} });
  useTabsStore.setState({
    tabs: [],
    unreadOutputIds: new Set(),
    root: { id: 'pane-test', type: 'pane', activeTabId: null },
    activePaneId: 'pane-test',
    activeId: null,
    zoomedPaneId: null,
    tiling: null,
  });
}

const tab = (id: string) => useTabsStore.getState().tabs.find((candidate) => candidate.id === id)!;

/** A real xterm parser feeding a tab, wired as the terminal view wires it. */
function session(profile: SessionProfile, title: string, sshHosts: { aliases: string[] }[] = []) {
  const id = useTabsStore.getState().open(profile, title);
  const term = new Terminal({ allowProposedApi: true });
  const reported: string[] = [];
  const titles = attachRemoteTitle(term, (text) => {
    reported.push(text);
    applyRemoteTitle(id, text, sshHosts);
  });
  /** Each chunk is parsed on its own, like separate WebSocket frames. */
  const receive = async (...chunks: Array<string | Uint8Array>) => {
    for (const chunk of chunks) {
      term.write(chunk);
      await vi.advanceTimersByTimeAsync(1);
    }
    await vi.advanceTimersByTimeAsync(REMOTE_TITLE_INTERVAL_MS);
  };
  return { id, term, reported, titles, receive };
}

describe('titles a session sets', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetTabs();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('names a lab console tab after the node, as the console server sends it on connect', async () => {
    const { id, receive } = session(CONSOLE, CONSOLE_ADDRESS);
    // ts_accept() writes the sequence head, the node name and BEL separately.
    await receive('\x1b]0;', 'R3', '\x07', '\r\n\r\nR3 console\r\nR3#');
    expect(tabTitle(tab(id))).toBe('R3');
    expect(tab(id).title).toBe(CONSOLE_ADDRESS);
  });

  it('reads a title whose UTF-8 bytes arrive split', async () => {
    const { id, receive } = session(CONSOLE, CONSOLE_ADDRESS);
    const bytes = new TextEncoder().encode('\x1b]2;Röuter\x07');
    await receive(bytes.slice(0, 6), bytes.slice(6));
    expect(tabTitle(tab(id))).toBe('Röuter');
  });

  it('takes OSC 2 ended by ST, and not an icon name from OSC 1', async () => {
    const { id, reported, receive } = session(CONSOLE, CONSOLE_ADDRESS);
    await receive('\x1b]1;icon\x07');
    expect(reported).toEqual([]);
    await receive('\x1b]2;edge-1\x1b\\');
    expect(tabTitle(tab(id))).toBe('edge-1');
  });

  it('gives the tab its own title back when the session clears it', async () => {
    const { id, receive } = session(CONSOLE, CONSOLE_ADDRESS);
    await receive('\x1b]0;R3\x07');
    await receive('\x1b]0;\x07');
    expect(useRemoteTitleStore.getState().byTab).toEqual({});
    expect(tabTitle(tab(id))).toBe(CONSOLE_ADDRESS);
  });

  it('shows only the latest of titles set in quick succession', async () => {
    const { id, reported, receive } = session(
      { kind: 'ssh', target: 'admin@192.0.2.20' },
      'admin@192.0.2.20',
    );
    await receive('\x1b]2;admin@r1: ~\x07');
    // A shell titles a quick command, then its next prompt, within one interval.
    await receive('\x1b]2;ls\x07', '\x1b]2;admin@r1: ~\x07');
    await receive(Array.from({ length: 500 }, (_, index) => `\x1b]2;spin ${index}\x07`).join(''));
    expect(reported).toEqual(['admin@r1: ~', 'admin@r1: ~', 'spin 499']);
    expect(tabTitle(tab(id))).toBe('spin 499');
  });

  it('reports nothing once the terminal is gone', async () => {
    const { reported, term, titles } = session(CONSOLE, CONSOLE_ADDRESS);
    term.write('\x1b]0;R3\x07');
    await vi.advanceTimersByTimeAsync(1);
    titles.dispose();
    await vi.advanceTimersByTimeAsync(REMOTE_TITLE_INTERVAL_MS);
    expect(reported).toEqual([]);
  });

  it('prints nothing for title stack requests', async () => {
    const { id, term, receive } = session(CONSOLE, CONSOLE_ADDRESS);
    await receive('\x1b[22;0t\x1b]2;notes.txt - VIM\x07\x1b[23;0t');
    expect(tabTitle(tab(id))).toBe('notes.txt - VIM');
    expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe('');
  });
});

describe('remote title text', () => {
  it('drops bidi overrides and invisible characters', () => {
    expect(remoteTitleText('R\u202Eexe.txt\u202C\u200B\u2066x\u2069\uFEFF')).toBe('Rexe.txtx');
  });

  it('turns control characters into spaces and trims', () => {
    expect(remoteTitleText(' a\tb\u0085c\x1b \n')).toBe('a b c');
    expect(remoteTitleText(' \u200B ')).toBe('');
  });

  it('caps a long title without splitting a character', () => {
    expect(remoteTitleText('x'.repeat(300_000))).toHaveLength(MAX_REMOTE_TITLE_LENGTH);
    const emoji = remoteTitleText('\u{1F600}'.repeat(300_000));
    expect(Array.from(emoji)).toHaveLength(MAX_REMOTE_TITLE_LENGTH);
    expect(emoji).toBe('\u{1F600}'.repeat(MAX_REMOTE_TITLE_LENGTH));
  });
});

describe('tabs that follow remote titles', () => {
  beforeEach(resetTabs);

  const opened = (profile: SessionProfile, title: string) => tab(useTabsStore.getState().open(profile, title));

  it('are the ones opened from a link or quick connect, named after the address', () => {
    for (const url of ['telnet://192.0.2.10:32769', 'telnet://[2001:db8::1]', 'ssh://admin@192.0.2.10:2222']) {
      const parsed = parseConnectionLink(url);
      if (!parsed.ok) throw new Error(url);
      const launch = resolveConnectionLink(parsed.link, [], []);
      if (launch.kind !== 'ad-hoc') throw new Error(url);
      expect(followsRemoteTitle(opened(launch.profile, launch.title), []), url).toBe(true);
    }
    expect(followsRemoteTitle(opened({ kind: 'ssh', target: 'admin@192.0.2.20' }, 'admin@192.0.2.20'), [])).toBe(true);
  });

  it('wait for the host list before an SSH tab follows', () => {
    expect(followsRemoteTitle(opened({ kind: 'ssh', target: '192.0.2.20' }, '192.0.2.20'), undefined)).toBe(false);
  });

  it('leave out saved hosts, ssh_config aliases, local shells and serial consoles', () => {
    const hosts = [{ aliases: ['core-1'] }];
    const tabs = [
      opened({ ...CONSOLE, profileId: 'saved-console' }, CONSOLE_ADDRESS),
      opened({ kind: 'ssh', target: 'admin@192.0.2.20', profileId: 'saved-ssh' }, 'admin@192.0.2.20'),
      opened({ kind: 'ssh', target: 'core-1' }, 'core-1'),
      opened({ kind: 'local' }, 'Local'),
      opened(
        { kind: 'serial', path: '/dev/ttyUSB0', baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' },
        '/dev/ttyUSB0',
      ),
    ];
    expect(tabs.map((candidate) => followsRemoteTitle(candidate, hosts))).toEqual([false, false, false, false, false]);
  });

  it('leave out tabs with a name of their own', () => {
    const lab = opened({ kind: 'ssh', target: 'admin@172.20.20.2' }, 'srl1 · lab-host');
    expect(followsRemoteTitle(lab, [])).toBe(false);
    const renamed = opened(CONSOLE, CONSOLE_ADDRESS);
    useTabsStore.getState().update(renamed.id, { title: 'Core' });
    expect(followsRemoteTitle(tab(renamed.id), [])).toBe(false);
  });
});

describe('applying a remote title', () => {
  beforeEach(resetTabs);

  it('leaves the tabs alone, whose title history, logs and workspaces use', () => {
    const id = useTabsStore.getState().open(CONSOLE, CONSOLE_ADDRESS);
    const tabsChanged = vi.fn();
    const unsubscribe = useTabsStore.subscribe(tabsChanged);
    for (let index = 0; index < 50; index++) applyRemoteTitle(id, `x@r3: /tmp/${index}`, []);
    unsubscribe();
    expect(tabsChanged).not.toHaveBeenCalled();
    expect(tab(id).title).toBe(CONSOLE_ADDRESS);
    expect(tabTitle(tab(id))).toBe('x@r3: /tmp/49');
  });

  it('notifies nobody when the title is unchanged', () => {
    const id = useTabsStore.getState().open(CONSOLE, CONSOLE_ADDRESS);
    applyRemoteTitle(id, 'R3', []);
    const listener = vi.fn();
    const unsubscribe = useRemoteTitleStore.subscribe(listener);
    applyRemoteTitle(id, 'R3', []);
    unsubscribe();
    expect(listener).not.toHaveBeenCalled();
  });

  it('is ignored by a tab the user renamed', () => {
    const id = useTabsStore.getState().open(CONSOLE, CONSOLE_ADDRESS);
    applyRemoteTitle(id, 'R3', []);
    // As the rename dialog does.
    useTabsStore.getState().update(id, { title: 'Core' });
    useRemoteTitleStore.getState().set(id, undefined);
    applyRemoteTitle(id, 'R4', []);
    expect(tabTitle(tab(id))).toBe('Core');
  });

  it('goes once an ssh_config alias names the target', () => {
    const id = useTabsStore.getState().open({ kind: 'ssh', target: 'lab-r1' }, 'lab-r1');
    applyRemoteTitle(id, 'x@lab-r1: ~', []);
    expect(tabTitle(tab(id))).toBe('x@lab-r1: ~');
    applyRemoteTitle(id, 'x@lab-r1: /tmp', [{ aliases: ['lab-r1'] }]);
    expect(tabTitle(tab(id))).toBe('lab-r1');
  });

  it('is forgotten when the tab closes', () => {
    const id = useTabsStore.getState().open(CONSOLE, CONSOLE_ADDRESS);
    applyRemoteTitle(id, 'R3', []);
    useTabsStore.getState().close(id);
    expect(useRemoteTitleStore.getState().byTab).toEqual({});
  });
});
