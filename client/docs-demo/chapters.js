// The tour, chapter by chapter. One small story: a fourth web server joins the
// others and all four get a release.
//
// A chapter is a list of steps, and each step serves both ways to take the
// tour. `show` does it with the tour's pointer. For a visitor who does it by
// hand, `ask` says what to do, `target` is what to press, `to` is where to drop
// it, and `watch` returns the test that says it is done.
//
// `begin` puts things in place whenever the chapter starts. `scene` does the
// same for a visitor who jumps there and has not seen the chapters before it.
// `seconds` is the length when it plays, with the time to look at the result.
import { IS_MAC } from '../src/platform.ts';
import { discoverHost } from '../src/environments.ts';
import { useEnvironmentsStore } from '../src/state/environments.ts';
import { useMultiExecStore } from '../src/state/multi-exec.ts';
import { useTabsStore } from '../src/state/tabs.ts';
import { useUiStore } from '../src/state/ui.ts';
import { flattenPaneLayout } from '../src/state/workspace-layout.ts';
import { terminalHandle } from '../src/terminal/terminal-registry.ts';
import { seen } from './actor.js';
import { ADDED, addedHost, addHost, hosts, volume } from './hosts.js';
import { commands } from './shell.js';

const RELEASE = '2.15.0';
const DEPLOY = './deploy.sh ' + RELEASE;
const COMPOSE = 'docker-compose.yml';
const tabs = () => useTabsStore.getState();
const ui = () => useUiStore.getState();
const plainTab = target => tabs().tabs.findLast(tab =>
  tab.profile?.target === target && !tab.tool && !tab.profile.environment);
const ready = tab => tab?.status === 'connected' && terminalHandle(tab.id) && tab;
const container = () => ready(tabs().tabs.findLast(tab => tab.profile?.environment?.kind === 'container'));
const filesTab = () => tabs().tabs.find(tab => tab.tool === 'files');

/** The client reads its hosts again, as it does when another window changed them. */
const channel = new BroadcastChannel('muxus-query-sync-v1');
const refreshHosts = () => channel.postMessage({ kind: 'stale', queryKeys: [['ssh-config']] });

/** The panes on screen, with the tab each one shows and its share of the canvas. */
const panes = () => flattenPaneLayout(tabs().root).panes.map(({ pane, rect }) => ({ id: pane.activeTabId, rect }));
const shown = target => panes().some(pane => pane.id === plainTab(target)?.id);
const terminalsShown = () => panes().filter(({ id }) => ready(tabs().tabs.find(tab => tab.id === id && !tab.tool))).length;
const layout = () => JSON.stringify(panes());

const nameOf = id => tabs().tabs.find(tab => tab.id === id)?.title ?? '';

const canvas = () => document.querySelector('[data-muxus-canvas]').getBoundingClientRect();
/**
 * Where to drop something at a side of the pane that shows a tab. It is less
 * than the half that opens there: the middle of a half is where the client
 * begins to take a drop for the pane itself.
 */
function sideOf(id, side) {
  const part = 0.4;
  const pane = panes().find(item => item.id === id);
  if (!pane) return undefined;
  const box = canvas();
  const area = {
    left: box.left + pane.rect.x * box.width, top: box.top + pane.rect.y * box.height,
    width: pane.rect.width * box.width, height: pane.rect.height * box.height,
  };
  const { left, top, width, height } = area;
  if (side === 'left') return { ...area, width: width * part };
  if (side === 'right') return { ...area, left: left + width * (1 - part), width: width * part };
  if (side === 'up') return { ...area, height: height * part };
  return { ...area, top: top + height * (1 - part), height: height * part };
}
const rightBorder = () => {
  const { right, top, height } = canvas();
  return { left: right - 22, top, width: 18, height };
};

const row = alias => `[role="treeitem"][aria-label="${alias}"]`;
const heading = id => `[data-muxus-pane-heading="${id}"]`;
const field = label => [...document.querySelectorAll('[role="dialog"] input')]
  .find(input => input.labels?.[0]?.textContent.startsWith(label));

export function createChapters(actor, { phone }) {
  const { click, drag, find, press, type, wait } = actor;
  /** The host the visitor added, under whatever name. */
  const mine = () => addedHost() ?? ADDED.alias;
  const web = () => ['web-01', 'web-02', 'web-03', mine()];
  /** The server the story stays with. */
  const main = () => phone ? mine() : 'web-01';

  const closeAll = keep => {
    for (const tab of tabs().tabs) if (!keep?.(tab)) tabs().close(tab.id);
  };
  const clean = () => {
    ui().setQuickLauncherOpen(false);
    useMultiExecStore.getState().setSelection([]);
  };
  const connected = target => find(() => ready(plainTab(target)));
  function ensureMine() {
    if (addedHost()) return;
    addHost(ADDED);
    refreshHosts();
  }
  /** Bring a host to the front, opening it if it is not there. */
  async function front(target) {
    ensureMine();
    const id = plainTab(target)?.id ?? tabs().open({ kind: 'ssh', target }, target);
    tabs().activate(id);
    tabs().showTerminal(id);
    await connected(target);
    return id;
  }
  /** The four web servers in a grid, as the first chapters leave them. */
  async function fleet() {
    ensureMine();
    if (!web().every(shown)) {
      closeAll();
      tabs().launchSet(web().map(target => ({ profile: { kind: 'ssh', target }, title: target })), 'grid');
    }
    for (const target of web()) await connected(target);
    if (!phone) ui().setSidebarView('hosts');
  }

  /** Type into a terminal through xterm, so mirrored input works as it does by hand. */
  async function shell(id, line) {
    actor.hide();
    const { paneId } = tabs().tabs.find(tab => tab.id === id);
    const input = await find(`[data-pane-id="${paneId}"] .xterm-helper-textarea`);
    const write = data => input.dispatchEvent(new InputEvent('input', { data, inputType: 'insertText', bubbles: true }));
    write('\x15');
    await type(line, write);
    await wait(240);
    write('\r');
  }

  const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const fill = (input, text, pace) => type(text, (_char, typed) => {
    // React only hears of a value that was set past its own setter.
    native.set.call(input, typed);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, pace);

  /** The line typed since then that reached at least this many shells. */
  function typedSince(least, test) {
    const from = commands.at(-1);
    return () => {
      const reached = new Set(commands.slice(commands.indexOf(from) + 1).filter(test).map(item => item.name));
      return reached.size >= least;
    };
  }

  const add = {
    name: 'Add', seconds: 9.5,
    title: 'Add a host',
    text: 'It goes into your ~/.ssh/config, so every other tool knows it too.',
    async begin() {
      closeAll();
      if (hosts.delete(ADDED.alias)) refreshHosts();
      ui().setSidebarView('hosts');
    },
    steps: [{
      ask: 'Press + above the list and choose “Add host…”.',
      target: () => seen('[role="menuitem"]', 'Add host') ?? seen('#root [aria-label="Add"]'),
      watch: () => () => field('Alias'),
      async show() {
        await wait(350);
        if (!seen('[role="menuitem"]', 'Add host')) await click('#root [aria-label="Add"]');
        await click('[role="menuitem"]', 'Add host');
      },
    }, {
      ask: 'Type a name and any address, then “Save & connect”.',
      target: () => ['Alias', 'HostName'].map(field).find(input => input && !input.value) ??
        seen('[role="dialog"] button', 'Save & connect') ??
        (addedHost() ? seen(row(mine())) : undefined),
      watch: () => () => addedHost() && ready(plainTab(mine())),
      async show() {
        await find(() => field('Alias'));
        await wait(250);
        for (const [label, text] of [['Alias', ADDED.alias], ['HostName', ADDED.hostname], ['User', ADDED.user], ['Folder', 'web']]) {
          const input = await click(() => field(label));
          input.focus();
          await fill(input, text, 34);
        }
        await click('[role="option"]', 'Production');
        await wait(150);
        await click('[role="dialog"] button', 'Save & connect');
        await connected(ADDED.alias);
        actor.hide();
      },
    }],
  };

  const largest = () => panes().toSorted((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height)[0]?.id;
  const nextWeb = () => web().find(target => !shown(target));
  const tile = {
    name: 'Tile', seconds: 8.5,
    title: 'Drag hosts side by side',
    text: 'Where you drop one is where its pane opens.',
    async scene() {
      closeAll();
      await front(mine());
    },
    begin() { ui().setSidebarView('hosts'); },
    steps: [{
      ask: 'Drag web-01 from the list onto the left half of the terminal.',
      target: () => seen(row('web-01')),
      to: () => sideOf(tabs().activeId, 'left'),
      watch: () => () => terminalsShown() > 1,
      async show() {
        const at = plainTab(mine()).id;
        await drag(row('web-01'), () => sideOf(at, 'left'), 'web-01');
        await connected('web-01');
      },
    }, {
      ask: 'Two more: drop them above or below, wherever you like.',
      target: () => seen(row(nextWeb())),
      to: () => sideOf(largest(), 'down'),
      watch: () => () => terminalsShown() > 3,
      async show() {
        const places = { 'web-02': ['web-01', 'down'], 'web-03': [mine(), 'up'] };
        for (const target of web().filter(item => !shown(item))) {
          const [beside, side] = places[target] ?? [undefined, 'down'];
          const id = beside && shown(beside) ? plainTab(beside).id : largest();
          await drag(row(target), () => sideOf(id, side), target, true);
          await connected(target);
        }
      },
    }],
  };

  /** Two panes to swap: web-02 and web-03, or whatever is there. */
  const pair = () => {
    const ids = panes().map(pane => pane.id);
    const wanted = [plainTab('web-03')?.id, plainTab('web-02')?.id].filter(id => ids.includes(id));
    return wanted.length === 2 ? wanted : [ids.at(-1), ids[0]];
  };
  const arrange = {
    name: 'Arrange', seconds: 8,
    title: 'Rearrange by dragging',
    text: 'Swap two panes, or pull a tab out into its own row beside the rest.',
    scene: fleet,
    steps: [{
      ask: 'Drag one pane by its title onto the title of another. They trade places.',
      target: () => seen(heading(pair()[0])),
      to: () => seen(heading(pair()[1]))?.getBoundingClientRect(),
      watch: () => {
        const before = layout();
        return () => layout() !== before;
      },
      async show() {
        const [from, onto] = pair();
        await wait(250);
        await drag(heading(from), () => seen(heading(onto)).getBoundingClientRect(), nameOf(from));
        await wait(500);
      },
    }, {
      ask: 'Now drag a tab to the right border. It gets a row of tabs of its own.',
      target: () => seen(`[data-muxus-tab="${plainTab(mine())?.id}"]`),
      to: rightBorder,
      watch: () => () => tabs().tabViews.length > 1,
      async show() {
        await drag(`[data-muxus-tab="${plainTab(mine()).id}"]`, rightBorder, mine());
        await wait(300);
        actor.hide();
      },
    }],
  };

  const broadcast = {
    name: 'Type once', seconds: 10,
    title: 'Type once, run it on every server',
    text: 'Each key goes to all of them. The tabs show how far they are.',
    scene: fleet,
    begin() { ui().setSidebarPanelOpen(false); },
    steps: [{
      ask: 'Open multi-execution and choose “Visible splits”.',
      target: () => seen('.MuiPopover-paper button', 'Visible splits') ?? seen('[aria-label="Configure multi-execution"]'),
      watch: () => () => useMultiExecStore.getState().selectedIds.length > 1,
      async show() {
        await wait(250);
        if (!seen('.MuiPopover-paper button', 'Visible splits')) await click('[aria-label="Configure multi-execution"]');
        await click('.MuiPopover-paper button', 'Visible splits');
        await wait(400);
      },
    }, {
      ask: 'Click a terminal, type `' + DEPLOY + '` and press Enter.',
      target: () => seen('.MuiPopover-paper') ? undefined : seen('[data-pane-id] .xterm-screen'),
      watch: () => {
        press('Escape');
        return typedSince(2, item => item.line);
      },
      async show() {
        press('Escape');
        const id = plainTab('web-01')?.id ?? tabs().activeId;
        tabs().activate(id);
        await wait(300);
        await shell(id, DEPLOY);
      },
      linger: 5500,
    }],
  };

  const deploy = {
    name: 'Run', seconds: 7,
    title: 'Run something on it',
    text: 'The tab shows how far a program is, also when you look elsewhere.',
    scene: () => front(main()),
    steps: [{
      ask: 'Type `' + DEPLOY + '` and press Enter.',
      target: () => seen('.xterm-screen'),
      watch: () => typedSince(1, item => item.line),
      show: () => shell(plainTab(main()).id, DEPLOY),
      linger: 5000,
    }],
  };

  const composePath = () => volume(main()).home + '/' + COMPOSE;
  const editorOpen = () => tabs().tabs.some(tab => tab.activeEditorPath?.endsWith(COMPOSE));
  const files = {
    name: 'Files', seconds: phone ? 9 : 13,
    title: phone ? 'Edit files on the server' : 'Files beside the terminal',
    text: phone ? 'Open one, change it and save.' : 'Drag the file browser next to the shell. Edit, save, and the shell sees it.',
    async begin() {
      closeAll(tab => tab.tool !== 'files' && !tab.profile?.environment);
      const id = await front(main());
      tabs().closeEditor(id, composePath());
      if (phone) return;
      // One row of tabs again, with this one alone on screen.
      const view = tabs().tabViews.find(item => item.groups.some(group => group.key === id));
      for (const tab of tabs().tabs) if (view) tabs().moveTabToView(tab.id, view.id);
      tabs().activate(id);
      tabs().showAlone([id]);
      ui().setSidebarPanelOpen(false);
    },
    steps: [phone ? {
      ask: 'Open the file browser.',
      target: () => seen('#root nav [aria-label="File browser"]'),
      watch: () => () => ui().sidebarView === 'files' && ui().sidebarPanelOpen,
      show: () => click('#root nav [aria-label="File browser"]'),
    } : {
      ask: 'Drag the folder icon onto the right half of the terminal.',
      target: () => seen('#root nav [aria-label="File browser"]'),
      to: () => sideOf(plainTab(main())?.id, 'right'),
      watch: () => () => filesTab(),
      async show() {
        await wait(350);
        const { id } = plainTab(main());
        await drag('#root nav [aria-label="File browser"]', () => sideOf(id, 'right'), 'File browser');
      },
    }, {
      ask: 'Open `' + COMPOSE + '`.',
      target: () => seen(`.file-name[title="${COMPOSE}"]`),
      watch: () => editorOpen,
      async show() {
        await wait(300);
        await click(`.file-name[title="${COMPOSE}"]`);
      },
    }, {
      ask: 'Change `LOG_LEVEL`, or anything else, and save.',
      target: () => seen('#root [aria-label="Save this file"]:enabled'),
      watch() {
        const read = () => volume(main()).get(composePath())?.content;
        const before = read();
        return () => read() !== before;
      },
      async show() {
        const { monaco } = await import('../src/editor/monaco-setup.ts');
        const editor = await find(() => monaco.editor.getEditors().find(item => item.getModel()?.getValue().includes('LOG_LEVEL')));
        if (phone) ui().setSidebarPanelOpen(false);
        await wait(500);
        actor.hide();
        const [match] = editor.getModel().findMatches('(?<=LOG_LEVEL: )\\w+', false, true, true, null, false);
        const level = match && editor.getModel().getValueInRange(match.range) === 'info' ? 'debug' : 'info';
        editor.focus();
        if (match) editor.setSelection(match.range);
        await wait(450);
        await type(level, char => editor.trigger('keyboard', 'type', { text: char }), 80);
        editor.trigger('keyboard', 'hideSuggestWidget', {});
        await wait(250);
        await click('#root [aria-label="Save this file"]');
      },
    }, ...phone ? [] : [{
      ask: 'The shell sees it: `grep LOG ' + COMPOSE + '`',
      target: () => seen(`[data-pane-id="${plainTab(main())?.paneId}"] .xterm-screen`),
      watch: () => typedSince(1, item => item.line.includes(COMPOSE)),
      async show() {
        await wait(350);
        const { id } = plainTab(main());
        tabs().activate(id);
        await shell(id, 'grep LOG ' + COMPOSE);
      },
    }]],
  };

  const keys = phone ? undefined : IS_MAC ? ['⌘', 'K'] : ['Ctrl', 'K'];
  const launcherInput = () => seen('.MuiDialog-root input');
  const jump = {
    name: 'Jump', seconds: 10,
    title: 'Jump into a container',
    keys, text: (phone ? 'The search ' : '') + 'finds hosts, tabs, files and containers. Pictures come over SSH as well.',
    async begin() {
      closeAll(tab => !tab.profile?.environment);
      await front(main());
      // The containers are new since the rollout: read them again.
      const host = Object.values(useEnvironmentsStore.getState().entries).find(entry => entry.label === main());
      if (host) void discoverHost(host, { automatic: true, interactive: false, quiet: true });
      ui().setSidebarPanelOpen(false);
    },
    steps: [{
      keys, ask: phone ? 'Tap the search, type `edge` and pick one.' : 'opens the search. Type `edge` and pick a container.',
      target: () => launcherInput() ? undefined : seen('#root [aria-label="Quick launcher"]'),
      watch: () => container,
      async show() {
        await wait(250);
        if (!launcherInput()) {
          if (phone) await click('#root [aria-label="Quick launcher"]');
          else press('k', document.body, { code: 'KeyK', ctrlKey: !IS_MAC, metaKey: IS_MAC });
        }
        actor.hide();
        const input = await find(launcherInput);
        await wait(400);
        await fill(input, 'edge ' + main(), 80);
        await wait(900);
        press('Enter', input);
        await find(container);
      },
    }, {
      ask: (phone ? '' : 'You are in the container. ') + 'Type `icat p95.png` and press Enter.',
      target: () => seen(`[data-pane-id="${container()?.paneId}"] .xterm-screen`),
      watch: () => typedSince(1, item => item.line.startsWith('icat')),
      async show() {
        await wait(500);
        await shell(container().id, 'icat p95.png');
      },
      linger: 4000,
    }],
  };

  const monitor = {
    name: 'Monitor', seconds: 6,
    title: 'Watch every host',
    text: 'Processor, memory, disk and traffic of all open connections.',
    scene: phone ? () => front(main()) : fleet,
    begin() { ui().setSidebarPanelOpen(false); },
    steps: [{
      ask: 'Open the host monitor.',
      target: () => seen('#root nav [aria-label="Host monitor"]'),
      watch: () => () => seen('[aria-label^="Sort by"]'),
      async show() {
        await wait(150);
        await click('#root nav [aria-label="Host monitor"]');
        await wait(900);
        if (!phone) await click('[aria-label="Sort by CPU"]');
        await wait(300);
        actor.hide();
      },
      linger: 4000,
    }],
  };

  return {
    list: phone ? [add, deploy, files, jump, monitor] : [add, tile, arrange, broadcast, files, jump, monitor],
    clean,
  };
}
