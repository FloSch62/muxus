import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionProfile } from '@muxus/shared';
import { keyCommand } from '../../../client/src/keymap/commands.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { saveTerminalOutput } from '../../../client/src/terminal/save-output.js';
import {
  registerTerminal,
  type TerminalHandle,
} from '../../../client/src/terminal/terminal-registry.js';

const SSH: SessionProfile = { kind: 'ssh', target: 'core-rtr-1' };
const OUTPUT = 'show version\nTiMOS-C-25.3.R1\n';
const HTML = '<html><body><pre>show version</pre></body></html>';

interface Saved {
  name: string;
  type: string;
  text: string;
}

const unregisters: Array<() => void> = [];
let saved: Promise<Saved>[] = [];

beforeEach(() => {
  saved = [];
  useTabsStore.setState({
    tabs: [],
    root: { id: 'pane-save', type: 'pane', activeTabId: null },
    activePaneId: 'pane-save',
    activeId: null,
    zoomedPaneId: null,
  });
  // saveTextFile hands a Blob to a download link; capture what it would write.
  const blobs = new Map<string, Blob>();
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => {
      const url = `blob:${blobs.size}`;
      blobs.set(url, blob);
      return url;
    },
    revokeObjectURL: () => undefined,
  });
  vi.stubGlobal('document', {
    createElement: () => {
      const link = {
        href: '',
        download: '',
        click: () => {
          const blob = blobs.get(link.href)!;
          saved.push(blob.text().then((text) => ({ name: link.download, type: blob.type, text })));
        },
      };
      return link;
    },
  });
});

afterEach(() => {
  for (const unregister of unregisters.splice(0)) unregister();
  vi.unstubAllGlobals();
});

function openTab(profile: SessionProfile, title: string) {
  const id = useTabsStore.getState().open(profile, title);
  const handle = { bufferText: vi.fn(() => OUTPUT), bufferHtml: vi.fn(() => HTML) };
  unregisters.push(registerTerminal(id, handle as unknown as TerminalHandle));
  return { id, ...handle };
}

describe('saving terminal output', () => {
  it('writes scrollback and screen as a text file named after the tab', async () => {
    const { id } = openTab(SSH, 'Core RTR 1');

    expect(saveTerminalOutput(id)).toBe(true);
    expect(saved).toHaveLength(1);
    const file = await saved[0]!;
    expect(file.name).toMatch(/^muxus-core-rtr-1-\d{8}-\d{6}\.txt$/);
    expect(file.type).toBe('text/plain;charset=utf-8');
    expect(file.text).toBe(OUTPUT);
  });

  it('writes HTML when the colours are wanted', async () => {
    const { id, bufferText } = openTab(SSH, 'Core RTR 1');

    expect(saveTerminalOutput(id, 'html')).toBe(true);
    const file = await saved[0]!;
    expect(file.name).toMatch(/^muxus-core-rtr-1-\d{8}-\d{6}\.html$/);
    expect(file.type).toBe('text/html;charset=utf-8');
    expect(file.text).toBe(HTML);
    expect(bufferText).not.toHaveBeenCalled();
  });

  it('needs neither session logging nor a live session', async () => {
    const { id } = openTab(SSH, 'Core RTR 1');
    useTabsStore.getState().update(id, { status: 'closed', loggingEnabled: false });

    expect(saveTerminalOutput(id)).toBe(true);
    expect((await saved[0]!).text).toBe(OUTPUT);
  });

  it('saves the tab it was asked for, not the active one', async () => {
    const background = openTab(SSH, 'Background');
    const active = openTab(SSH, 'Active');
    expect(useTabsStore.getState().activeId).toBe(active.id);

    expect(saveTerminalOutput(background.id)).toBe(true);
    expect((await saved[0]!).name).toMatch(/^muxus-background-/);
    expect(active.bufferText).not.toHaveBeenCalled();
  });

  it('does nothing for a tab without a terminal', () => {
    const id = useTabsStore.getState().open(SSH, 'No terminal yet');

    expect(saveTerminalOutput(id)).toBe(false);
    expect(saveTerminalOutput(undefined)).toBe(false);
    expect(saveTerminalOutput('gone')).toBe(false);
    expect(saved).toEqual([]);
  });
});

describe('the Save terminal output commands', () => {
  it('are unbound, listed in the launcher and found by "export"', () => {
    for (const id of ['terminal.save-output', 'terminal.save-output-html']) {
      const command = keyCommand(id)!;
      expect(command.defaultChords).toEqual([]);
      expect(command.palette).not.toBe(false);
      expect(command.keywords).toContain('export');
    }
  });

  it('leave the key alone without a terminal and save the active one otherwise', async () => {
    expect(keyCommand('terminal.save-output')!.run()).toBe(false);
    expect(keyCommand('terminal.save-output-html')!.run()).toBe(false);

    openTab(SSH, 'Edge 2');
    expect(keyCommand('terminal.save-output')!.run()).toBe(true);
    expect(keyCommand('terminal.save-output-html')!.run()).toBe(true);
    const files = await Promise.all(saved);
    expect(files.map((file) => file.text)).toEqual([OUTPUT, HTML]);
    expect(files[0]!.name).toMatch(/^muxus-edge-2-.*\.txt$/);
    expect(files[1]!.name).toMatch(/^muxus-edge-2-.*\.html$/);
  });
});
