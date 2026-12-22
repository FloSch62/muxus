// What the tour plays, in the order it plays it. One small story: a release
// goes out to the web servers. `seconds` is the length of a chapter, with the
// time to look at its result. `scene` prepares it when a visitor jumps there.
import { IS_MAC } from '../src/platform.ts';
import { discoverHost } from '../src/environments.ts';
import { useEnvironmentsStore } from '../src/state/environments.ts';
import { useMultiExecStore } from '../src/state/multi-exec.ts';
import { useTabsStore } from '../src/state/tabs.ts';
import { useUiStore } from '../src/state/ui.ts';
import { terminalHandle } from '../src/terminal/terminal-registry.ts';

const RELEASE = '2.15.0';
const WEB = ['web-01', 'web-02', 'web-03', 'web-04'];
const tabs = () => useTabsStore.getState();
const ui = () => useUiStore.getState();
const plainTab = target => tabs().tabs.find(tab =>
  tab.profile?.target === target && !tab.tool && !tab.profile.environment);

export function createChapters(actor, { phone }) {
  const narrow = innerWidth < 1100;
  /** The server the story stays with. A phone opens it from the list, next to the one already open. */
  const main = phone ? 'web-02' : 'web-01';
  const { click, find, press, type, wait } = actor;

  const closeAll = keep => {
    for (const tab of tabs().tabs) if (!keep?.(tab)) tabs().close(tab.id);
  };
  const clean = () => {
    ui().setQuickLauncherOpen(false);
    useMultiExecStore.getState().setSelection([]);
  };
  const connected = target => find(() => {
    const tab = plainTab(target);
    return tab?.status === 'connected' && terminalHandle(tab.id) && tab;
  });
  /** Bring a host to the front, opening it if it is not there. */
  async function front(target) {
    const id = plainTab(target)?.id ?? tabs().open({ kind: 'ssh', target }, target);
    tabs().activate(id);
    tabs().showTerminal(id);
    await connected(target);
    return id;
  }
  /** The four web servers in a grid, as the first chapter leaves them. */
  async function fleet() {
    if (!WEB.every(plainTab)) {
      closeAll();
      tabs().launchSet(WEB.map(target => ({ profile: { kind: 'ssh', target }, title: target })), 'grid');
    }
    for (const target of WEB) await connected(target);
    if (narrow) ui().setSidebarPanelOpen(false);
  }

  /** Type into the focused terminal, through xterm, so mirrored input works as it does by hand. */
  async function shell(id, line) {
    actor.hide();
    const field = await find('[data-pane-id="' + tabs().tabs.find(tab => tab.id === id).paneId + '"] .xterm-helper-textarea');
    const write = data => field.dispatchEvent(new InputEvent('input', { data, inputType: 'insertText', bubbles: true }));
    await type(line, write);
    await wait(260);
    write('\r');
  }

  async function openLauncher(query) {
    if (phone) await click('#root [aria-label="Quick launcher"]');
    actor.hide();
    if (!phone) press('k', document.body, { code: 'KeyK', ctrlKey: !IS_MAC, metaKey: IS_MAC });
    const field = await find('.MuiDialog-root input');
    await wait(450);
    // React only hears of a value that was set past its own setter.
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    await type(query, (_char, typed) => {
      native.set.call(field, typed);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }, 95);
    return field;
  }

  const launch = {
    name: 'Launch', seconds: 6.5,
    title: 'Open a whole folder',
    text: 'Four web servers, connected side by side.',
    async scene() {
      closeAll();
      ui().setSidebarView('hosts');
    },
    async play() {
      await wait(500);
      await click('[aria-label="Launch Web"]');
      await click('[role="dialog"] button[aria-label="Grid"]');
      await wait(200);
      await click('[role="dialog"] button', 'Launch group');
      for (const target of WEB) await connected(target);
      actor.hide();
    },
  };

  const broadcast = {
    name: 'Type once', seconds: 11,
    title: 'Type once, run it on every server',
    text: 'Each key goes to all four. The tabs show how far they are.',
    scene: fleet,
    async play() {
      if (narrow) ui().setSidebarPanelOpen(false);
      await wait(300);
      await click('[aria-label="Configure multi-execution"]');
      await click('.MuiPopover-paper button', 'Visible splits');
      await wait(500);
      press('Escape');
      const id = plainTab(main).id;
      tabs().activate(id);
      await wait(350);
      await shell(id, './deploy.sh ' + RELEASE);
    },
  };

  const open = {
    name: 'Open', seconds: 10,
    title: 'Open a host',
    text: 'Tap it in the list and you are in. This one gets a new release.',
    async scene() { ui().setSidebarView('hosts'); },
    async play() {
      await wait(700);
      await click('[role="treeitem"][aria-label="' + main + '"]');
      await connected(main);
      await wait(500);
      await shell(plainTab(main).id, './deploy.sh ' + RELEASE);
    },
  };

  const edit = {
    name: 'Edit', seconds: 9.5,
    title: 'Edit files on the server',
    text: 'Open one from the file browser, change it and save.',
    async scene() {
      if (phone) await front(main);
      else await fleet();
    },
    async play() {
      const id = plainTab(main).id;
      const path = '/home/deploy/docker-compose.yml';
      tabs().closeEditor(id, path);
      tabs().activate(id);
      await wait(200);
      const { activePaneId, zoomedPaneId } = tabs();
      if (!phone && zoomedPaneId !== activePaneId) {
        await click('[data-pane-id="' + activePaneId + '"] [aria-label="Maximize pane"]');
      }
      if (ui().sidebarView !== 'files' || !ui().sidebarPanelOpen) await click('#root nav [aria-label="File browser"]');
      await wait(350);
      await click('[data-sidebar-surface] .file-name[title="docker-compose.yml"]');
      const { monaco } = await import('../src/editor/monaco-setup.ts');
      const editor = await find(() => monaco.editor.getEditors().find(item => item.getModel()?.getValue().includes('LOG_LEVEL')));
      if (phone) ui().setSidebarPanelOpen(false);
      await wait(700);
      actor.hide();
      const [match] = editor.getModel().findMatches('(?<=LOG_LEVEL: )\\w+', false, true, true, null, false);
      const level = match && editor.getModel().getValueInRange(match.range) === 'info' ? 'debug' : 'info';
      editor.focus();
      if (match) editor.setSelection(match.range);
      await wait(600);
      await type(level, char => editor.trigger('keyboard', 'type', { text: char }), 90);
      editor.trigger('keyboard', 'hideSuggestWidget', {});
      await wait(350);
      await click('#root [aria-label="Save this file"]');
    },
  };

  const jump = {
    name: 'Jump', seconds: 10,
    title: 'Jump into a container',
    keys: phone ? undefined : IS_MAC ? ['⌘', 'K'] : ['Ctrl', 'K'],
    text: (phone ? 'The search ' : '') + 'finds hosts, tabs, files and containers.',
    async scene() { await front(main); },
    async play() {
      // The containers are new since the rollout: read them again.
      const host = Object.values(useEnvironmentsStore.getState().entries).find(entry => entry.label === main);
      if (host) void discoverHost(host, { automatic: true, interactive: false, quiet: true });
      ui().setSidebarPanelOpen(false);
      await wait(300);
      const field = await openLauncher('edge ' + main);
      await wait(1100);
      press('Enter', field);
      const tab = await container();
      await wait(500);
      await shell(tab.id, 'tail -f logs/access.log');
    },
  };
  const container = () => find(() => {
    const tab = tabs().tabs.findLast(item => item.profile?.environment?.kind === 'container');
    return tab?.status === 'connected' && terminalHandle(tab.id) && tab;
  });

  const picture = {
    name: 'Picture', seconds: 8,
    title: 'Draw a chart in the terminal',
    text: phone ? 'Images come over SSH, even from inside a container.' : 'Split the pane first. Images come over SSH, even from inside a container.',
    async scene() {
      closeAll(tab => WEB.includes(tab.profile?.target) && !tab.profile.environment);
      await front(main);
      const id = tabs().open({
        kind: 'ssh', target: main, environment: { kind: 'container', runtime: 'docker', container: 'edge' },
      }, 'edge · ' + main);
      await container();
      terminalHandle(id).sendInput('tail -f logs/access.log\r');
    },
    async play() {
      ui().setSidebarPanelOpen(false);
      const first = await container();
      tabs().activate(first.id);
      await wait(300);
      if (phone) {
        terminalHandle(first.id).sendInput('\x03');
        await wait(300);
        await shell(first.id, 'icat p95.png');
        return;
      }
      await click('#root [aria-label="Split right"]');
      const second = await find(() => {
        const tab = tabs().tabs.find(item => item.id === tabs().activeId);
        return tab?.id !== first.id && tab?.status === 'connected' && terminalHandle(tab.id) && tab;
      });
      await wait(500);
      await shell(second.id, 'icat p95.png');
    },
  };

  const monitor = {
    name: 'Monitor', seconds: 7,
    title: 'Watch every host',
    text: 'Processor, memory, disk and traffic of all open connections.',
    scene: phone ? () => front(main) : fleet,
    async play() {
      ui().setSidebarPanelOpen(false);
      await wait(200);
      await click('#root nav [aria-label="Host monitor"]');
      await wait(1100);
      if (!phone) await click('[aria-label="Sort by CPU"]');
      await wait(500);
      actor.hide();
    },
  };

  const list = phone ? [open, edit, jump, picture, monitor] : [launch, broadcast, edit, jump, picture, monitor];
  return { list, clean };
}

