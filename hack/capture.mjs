// Screenshot capture for the Muxus docs.
//
//   node hack/capture.mjs               # light theme, every shot
//   THEME=dark node hack/capture.mjs    # dark variants, written as <name>-dark.png
//   node hack/capture.mjs sftp          # only shots whose name contains "sftp"
//   node hack/capture.mjs 'tab|panes'   # a regular expression works too
//
// It boots the sandbox from hack/demo-env.mjs first, so every host, folder,
// tunnel and file on screen is invented. Set CHROME to override the browser.
import fs from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { fakeHostMonitor, fakeSourceControl, installCaptureFakes } from './capture-fakes.mjs';
import { GALLERY_HOST, HAS_YAZI, startDemoEnv } from './demo-env.mjs';

const ONLY = process.argv[2];
const THEME = process.env.THEME === 'dark' ? 'dark' : 'light';
const SUFFIX = THEME === 'dark' ? '-dark' : '';
const OUT = 'docs/assets/screenshots';
const VIEW = { width: 1420, height: 880 };
const SCALE = 2;
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';

const env = await startDemoEnv();
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
await fs.mkdir(OUT, { recursive: true });

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Preferences worth having in every shot, seeded before the app boots. */
const BASE_PREFS = {
  themeMode: THEME,
  monoFontSize: 14,
  // Prompt detection reads the DOM renderer's .xterm-rows.
  webglRenderer: false,
  fontFamily: 'JetBrains Mono',
  lineHeight: 1.1,
  lightTerminalScheme: 'github-light',
  darkTerminalScheme: 'vscode-dark',
  sidebarWidth: 286,
  commandButtons: [],
  keywordHighlights: [],
  sidebarFolderStyles: {
    'folder:production': { color: '#ef4444', icon: 'cloud' },
    'folder:production/web': { color: '#3b82f6', icon: 'server' },
    'folder:production/data': { color: '#f97316', icon: 'storage' },
    'folder:lab': { color: '#22c55e', icon: 'lab' },
    'folder:lab/fabric': { color: '#a855f7', icon: 'lan' },
  },
};

/**
 * Windows still open. A shot that fails skips its close, and a window left
 * open keeps saving its layout as a new "Workspace n" after every sweep.
 */
const openContexts = new Set();

/** A fresh window. Workspaces are cleared first so tabs never leak between shots. */
async function open(prefs = {}, seed) {
  // Twice: the window that just closed flushes its layout with a keepalive
  // request that can land after the first sweep.
  await purgeWorkspaces();
  await wait(500);
  await purgeWorkspaces();
  // Anything a shot needs in the database has to land after the sweep and
  // before the window reads its catalog.
  if (seed) await seed();

  const context = await browser.newContext({
    viewport: VIEW,
    deviceScaleFactor: SCALE,
    colorScheme: THEME,
  });
  const page = await context.newPage();
  await installCaptureFakes(page, api);
  // Every window restores the last layout it saw, and a window that closes with
  // live tabs flushes one on its way out. Answer both restore lookups with
  // "nothing", so each shot starts from the same empty canvas.
  await page.route('**/api/workspaces/latest', (route) => route.fulfill({ json: { workspace: null } }));
  await page.route('**/api/workspaces/startup', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { workspace: null } })
      : route.continue(),
  );
  const state = JSON.stringify({ state: { ...BASE_PREFS, ...prefs }, version: 21 });
  await page.addInitScript((value) => localStorage.setItem('muxus-prefs', value), state);
  await page.goto(`${env.url}/?token=${env.token}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[aria-label="Add"]');
  await wait(900);
  openContexts.add(context);
  page.close_ = () => {
    openContexts.delete(context);
    return context.close();
  };
  return page;
}

async function purgeWorkspaces() {
  const { workspaces } = await api('/api/workspaces');
  for (const workspace of workspaces) await api(`/api/workspaces/${workspace.id}`, 'DELETE');
}

function api(route, method = 'GET', body) {
  return fetch(`${env.url}${route}`, {
    method,
    // No content-type without a body: Fastify refuses an empty JSON body, which
    // made every DELETE of the workspace sweep fail.
    headers: {
      authorization: `Bearer ${env.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).then((res) => (res.status === 204 ? null : res.json()));
}

/**
 * Screenshot. The pointer is parked in dead space first, because the button you
 * just clicked would otherwise be wearing its tooltip; pass `keepPointer` for
 * the shots that are *about* a hover.
 */
async function shot(page, name, { keepPointer = false, ...options } = {}) {
  if (!keepPointer) {
    await page.mouse.move(VIEW.width / 2, VIEW.height - 60);
    await wait(700);
  }
  // The status bar's CPU share is a rate, so it needs a second reading.
  await page
    .waitForFunction(() => !/CPU\s*(…|\.\.\.)/.test(document.body.innerText), undefined, { timeout: 8000 })
    .catch(() => undefined);
  const path = `${OUT}/${name}${SUFFIX}.png`;
  await page.screenshot({ path, ...options });
  // A window that is still painting yields a blank page, and a screenshot of
  // nothing succeeds just as quietly as a good one. Blank PNGs compress to a
  // few KiB, so retake once and fail loudly rather than ship an empty figure.
  if (await isBlank(path)) {
    await page.waitForSelector('[aria-label="Add"]', { state: 'attached' });
    await wait(2000);
    await page.screenshot({ path, ...options });
    if (await isBlank(path)) throw new Error(`${name}: captured a blank window`);
  }
}

const MIN_SHOT_BYTES = 40 * 1024;

async function isBlank(path) {
  const { size } = await fs.stat(path);
  return size < MIN_SHOT_BYTES;
}

/** Click a host in the sidebar and wait until its shell has drawn a prompt. */
async function connect(page, alias) {
  await page.locator(`[role="treeitem"][aria-label="${alias}"]`).first().click();
  const rows = page.locator('[data-pane-focused="true"] .xterm-rows');
  await rows.waitFor({ timeout: 25_000 }).catch(async (err) => {
    await page.screenshot({ path: `${OUT}/../debug-${alias}${SUFFIX}.png` });
    throw new Error(`${err.message.split('\n')[0]} — body: ${(await page.locator('body').innerText()).slice(0, 200).replace(/\n/g, ' | ')}`);
  });
  await rows.filter({ hasText: /[$#]\s*$/ }).waitFor({ timeout: 20_000 }).catch(() => undefined);
  await wait(700);
}

/** Settings sections remember their scroll position; start every shot at the top. */
async function scrollDialogTop(page) {
  // Every scrollable box, not just the dialog's: several portals render their
  // own [role="dialog"], and the first one is not necessarily the open one.
  await page.evaluate(() => {
    for (const element of document.querySelectorAll('*')) {
      if (element.scrollHeight > element.clientHeight + 8) element.scrollTop = 0;
    }
  });
  await wait(300);
}

/** Type into the focused terminal at a human-ish speed and let it answer. */
async function run(page, command, settle = 900) {
  await page.locator('.xterm-screen').last().click();
  await page.keyboard.type(command, { delay: 12 });
  await page.keyboard.press('Enter');
  await wait(settle);
}

const shots = [];
const add = (name, fn) => shots.push({ name, fn });

// ---------------------------------------------------------------------------

add('overview', async () => {
  const page = await open();
  await connect(page, 'web-01');
  await run(page, 'status');
  await run(page, 'll conf/');
  await shot(page, 'overview');
  await page.close_();
});

add('sidebar', async () => {
  const page = await open({ sidebarWidth: 300 });
  await connect(page, 'web-01');
  await run(page, 'status', 700);
  // The hover card is the point of this shot, so the pointer stays put.
  await page.locator('[role="treeitem"][aria-label*="db-primary"]').first().hover();
  await wait(1200);
  await shot(page, 'sidebar', {
    keepPointer: true,
    clip: { x: 0, y: 0, width: 620, height: VIEW.height },
  });
  await page.close_();
});

add('quick-connect', async () => {
  const page = await open({ sidebarWidth: 300 });
  await page.getByPlaceholder('Search or user@host ⏎').fill('ops@staging-07:2222');
  await wait(700);
  await shot(page, 'quick-connect', { clip: { x: 0, y: 0, width: 470, height: 460 } });
  await page.close_();
});

add('host-editor', async () => {
  const page = await open();
  await page.locator('[role="treeitem"][aria-label*="db-primary"]').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit host' }).first().click();
  await wait(900);
  await shot(page, 'host-editor');
  await page.close_();
});

add('host-editor-route', async () => {
  const page = await open();
  await page.locator('[role="treeitem"][aria-label*="db-primary"]').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit host' }).first().click();
  await wait(600);
  await page.getByRole('tab', { name: 'Connection route' }).click();
  await wait(600);
  await shot(page, 'host-editor-route');
  await page.close_();
});

add('host-editor-forwards', async () => {
  const page = await open();
  await page.locator('[role="treeitem"][aria-label*="db-primary"]').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit host' }).first().click();
  await wait(600);
  await page.getByRole('tab', { name: 'Forwarding' }).click();
  await wait(600);
  await shot(page, 'host-editor-forwards');
  await page.close_();
});

add('host-editor-preview', async () => {
  const page = await open();
  await page.locator('[role="treeitem"][aria-label*="db-primary"]').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit host' }).first().click();
  await wait(600);
  await page.getByRole('tab', { name: 'Advanced' }).click();
  await wait(1200);
  await shot(page, 'host-editor-preview');
  await page.close_();
});

add('serial-editor', async () => {
  const page = await open();
  await page.locator('[role="treeitem"][aria-label="lab-console"]').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit host' }).first().click();
  await wait(700);
  // The line settings are what a serial host is actually about.
  await page.getByRole('tab', { name: 'Line settings' }).click();
  await wait(700);
  await shot(page, 'serial-editor');
  await page.close_();
});

add('telnet-editor', async () => {
  const page = await open();
  await page.locator('[role="treeitem"][aria-label*="core-switch"]').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit host' }).first().click();
  await wait(900);
  await shot(page, 'telnet-editor');
  await page.close_();
});

add('rdp-editor', async () => {
  const page = await open();
  await page.locator('[role="treeitem"][aria-label="win-build"]').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit host' }).first().click();
  await wait(700);
  await page.getByRole('tab', { name: /Connection route/ }).click();
  await wait(700);
  await shot(page, 'rdp-editor');
  await page.close_();
});

add('web-editor-route', async () => {
  const page = await open();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Add host…' }).click();
  await page.getByRole('tab', { name: 'Web', exact: true }).click();
  await page.getByRole('textbox', { name: /^Name/ }).fill('Service dashboard');
  await page.getByRole('textbox', { name: /^Address/ }).fill('https://metrics.internal');
  await page.getByRole('tab', { name: 'Connection route' }).click();
  await page.getByRole('combobox', { name: 'SSH gateway' }).fill('bastion');
  await page.getByRole('option', { name: /bastion/ }).click();
  await page.getByRole('button', { name: 'Add fallback gateway' }).click();
  await page.getByRole('combobox', { name: /Then try/ }).fill('web-02');
  await page.getByRole('option', { name: /web-02/ }).click();
  await shot(page, 'web-editor-route', { scale: 'css', clip: await page.getByRole('dialog').boundingBox() });
  await page.close_();
});

add('remote-desktop', async () => {
  const page = await open();
  await connect(page, 'web-01');
  await run(page, 'status', 600);
  // The demo VNC server (hack/demo-vnc.mjs) draws an invented desktop.
  await page.locator('[role="treeitem"][aria-label="design-vm"]').first().click();
  await page.waitForFunction(() => {
    const view = [...document.querySelectorAll('[data-desktop-kind]')].find((element) => element.offsetParent);
    const canvas = view?.querySelector('canvas');
    return !!canvas && getComputedStyle(view.firstElementChild).visibility !== 'hidden' && canvas.width > 0;
  }, undefined, { timeout: 20_000 });
  await wait(1500);
  await shot(page, 'remote-desktop');
  await page.close_();
});

add('grouped-panes', async () => {
  const page = await open();
  await connect(page, 'web-02');
  await connect(page, 'web-01');
  await page.getByRole('button', { name: 'Show tab groups', exact: true }).click();
  await run(page, 'status');
  await run(page, 'll conf/');
  // The strip's buttons split the terminal as it is; the pane that asks is in the tab's menu.
  await page.getByRole('tablist', { name: 'Session tabs' }).getByRole('tab', { selected: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pane layout' }).click();
  await page.getByRole('menuitem', { name: 'Add pane to the right', exact: true }).click();
  await page.getByRole('button', { name: 'File browser', exact: true }).click();
  await page.getByText('docker-compose.yml', { exact: true }).first().waitFor();
  const strip = await page.getByRole('tablist', { name: 'Session tabs' }).boundingBox();
  await shot(page, 'grouped-panes', { clip: { ...strip, width: VIEW.width - strip.x, height: 490 } });
  await page.close_();
});

add('tab-views', async () => {
  const page = await open({ sidebarWidth: 240 });
  await connect(page, 'web-01');
  await run(page, 'tailaccess');
  await connect(page, 'web-02');
  await connect(page, 'cache-01');
  // The log gets a tab view of its own. The other two hosts stay tabs of the first.
  await page.getByRole('tab', { name: /web-01/ }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Tab views & windows' }).click();
  await page.getByRole('menuitem', { name: 'Move to a new tab view on the left', exact: true }).click();
  await wait(600);
  // The edge between the two tab views gives the log the room its lines need.
  const log = await page.locator('[data-muxus-tab-view]').first().boundingBox();
  await page.mouse.move(log.x + log.width, log.y + 300);
  await page.mouse.down();
  await page.mouse.move(log.x + log.width + 44, log.y + 300, { steps: 8 });
  await page.mouse.up();
  await wait(400);
  // The focus goes back to the tab view on the right, whose tabs then have the brighter titles.
  await page.locator('[data-muxus-tab-view]').last().getByRole('tab', { name: /cache-01/ }).click();
  await run(page, 'status');
  const rows = await page.locator('[data-muxus-tab-views]').boundingBox();
  await shot(page, 'tab-views', { clip: { ...rows, width: VIEW.width - rows.x, height: 350 } });
  await page.close_();
});

add('panes', async () => {
  const page = await open({ groupTabs: false });
  await connect(page, 'web-01');
  await run(page, 'status', 600);
  await page.keyboard.press('Control+Shift+ArrowRight');
  await wait(2500);
  await run(page, 'tailaccess', 800);
  await page.keyboard.press('Control+Shift+ArrowDown');
  await wait(2500);
  await run(page, 'll', 800);
  await shot(page, 'panes');
  await page.close_();
});

add('kitty-graphics', async () => {
  const page = await open();
  if (!HAS_YAZI) {
    process.stdout.write('(no yazi: set MUXUS_DEMO_YAZI; drawing the plot instead) ');
    await connect(page, 'web-01');
    await run(page, 'plot', 2500);
  } else {
    // yazi asks the terminal what it can draw and previews the picture under
    // the cursor with the kitty protocol.
    await connect(page, GALLERY_HOST);
    await run(page, 'cd renders && yazi', 3000);
    // Sorted: aurora, latency-p95, mandelbrot, NOTES.md, render.sh, synthwave.
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('j');
      await wait(250);
    }
    await wait(2500);
  }
  await shot(page, 'kitty-graphics');
  await page.close_();
});

add('quick-launcher', async () => {
  const page = await open();
  await connect(page, 'web-01');
  await page.keyboard.press('Control+k');
  await wait(600);
  await page.keyboard.type('web', { delay: 60 });
  await wait(900);
  await shot(page, 'quick-launcher');
  await page.close_();
});

add('sftp', async () => {
  const page = await open();
  await connect(page, 'web-01');
  await page.locator('nav[aria-label="Sidebar"] [aria-label$="ile browser"]').click();
  await wait(2000);
  await shot(page, 'sftp');
  await page.close_();
});

add('sftp-sides', async () => {
  const page = await open();
  await connect(page, 'web-01');
  await page.locator('nav[aria-label="Sidebar"] [aria-label$="ile browser"]').click();
  await page.getByRole('button', { name: 'Show other files beside' }).click();
  await page.getByPlaceholder('Search sessions and hosts').fill('web-02');
  await page.getByRole('button', { name: /^web-02 / }).click();
  const listing = page.locator('[data-file-browser]');
  await listing.getByText('notes.txt', { exact: true }).waitFor();
  for (const name of ['deploy.sh', 'docker-compose.yml']) {
    await listing.getByText(name, { exact: true }).click({ modifiers: ['ControlOrMeta'] });
  }
  const action = 'Copy 2 selected items to web-02';
  await page.getByRole('button', { name: action }).hover();
  await page.getByRole('tooltip', { name: action }).waitFor();
  await wait(400);
  await shot(page, 'sftp-sides', {
    scale: 'css', keepPointer: true, clip: { x: 0, y: 0, width: VIEW.width, height: 480 },
  });
  await page.close_();
});

add('source-control', async () => {
  const page = await open({ sidebarWidth: 450 });
  await fakeSourceControl(page);
  await connect(page, 'web-01');
  await page.getByRole('tab', { name: 'Source control' }).click();
  await page.getByText('docker-compose.yml', { exact: true }).click();
  await page.locator('.monaco-diff-editor .view-lines').filter({ hasText: '2.14.1' }).first().waitFor();
  await shot(page, 'source-control', { scale: 'css', clip: { x: 0, y: 0, width: VIEW.width, height: 570 } });
  await page.close_();
});

add('remote-editor', async () => {
  const page = await open();
  await connect(page, 'web-01');
  await page.locator('nav[aria-label="Sidebar"] [aria-label$="ile browser"]').click();
  await wait(2000);
  await page.getByText('docker-compose.yml').first().dblclick();
  await wait(3500);
  await shot(page, 'remote-editor');
  await page.close_();
});

add('tunnels', async () => {
  const page = await open();
  await connect(page, 'web-01');
  await page.locator('nav[aria-label="Sidebar"] [aria-label^="Port forwarding"]').click();
  await wait(1500);
  await shot(page, 'tunnels');
  await page.close_();
});

add('hosts-tab', async () => {
  const page = await open();
  await page.locator('[aria-label="Open the hosts as a tab"]').click();
  await wait(1500);
  await shot(page, 'hosts-tab');
  await page.close_();
});

add('host-monitor', async () => {
  const page = await open();
  await fakeHostMonitor(page);
  await connect(page, 'web-01');
  // connect() waits for a visible terminal, and the earlier tab's is hidden
  // while the next one dials; a fixed pause is enough here.
  for (const alias of ['web-02', 'cache-01', 'build-01']) {
    await page.locator(`[role="treeitem"][aria-label="${alias}"]`).first().click();
    await wait(3000);
  }
  await page.locator('nav[aria-label="Sidebar"] [aria-label="Host monitor"]').click();
  // The table is wide; give it the window by folding the hosts panel away.
  await page.locator('nav[aria-label="Sidebar"] [role="tab"][aria-label="Hosts"]').click();
  // Rates need two readings, five seconds apart by default.
  await wait(7000);
  await shot(page, 'host-monitor');
  await page.close_();
});

add('environments', async () => {
  const page = await open({ environmentsPanelWidth: 560 });
  await connect(page, 'web-01');
  await run(page, 'status', 600);
  await page.locator('nav[aria-label="Sidebar"] [aria-label="Workloads"]').click();
  await wait(2500);
  await page.getByText('Listening ports', { exact: true }).last().click();
  await wait(2000);
  await shot(page, 'environments');
  await page.close_();
});

add('rex', async () => {
  const page = await open({ sidebarWidth: 330 });
  await connect(page, 'build-01');
  // A host lists its sessions beneath itself once Muxus has looked at it.
  await page.locator('[role="treeitem"][aria-label$=" on build-01"]').nth(1).waitFor({ timeout: 20_000 });
  await wait(1500);
  await shot(page, 'rex');
  await page.close_();
});

add('workspaces', async () => {
  // A believable catalog: the auto-saved "Workspace 1" the other shots leave
  // behind says nothing about what workspaces are for.
  const page = await open({}, async () => {
    for (const [name, hosts] of [
      ['Morning check', ['web-01', 'web-02', 'cache-01']],
      ['Fabric lab', ['lab-leaf-01', 'lab-spine-01']],
      ['Incident 4821', ['db-01', 'bastion']],
    ]) {
      await api('/api/workspaces', 'PUT', { name, layout: paneLayout(name, hosts), multiExecGroups: [] });
    }
  });
  // No session is opened here on purpose: an idle window never auto-saves, so
  // the list stays the three workspaces this shot is about.
  await page.getByRole('button', { name: /Workspace|Unsaved/ }).first().click();
  await page.getByRole('menuitem', { name: 'Manage workspaces…' }).click();
  await wait(1200);
  await shot(page, 'workspaces');
  await page.close_();
});

/** One pane holding a tab per host — enough for a saved-workspace record. */
function paneLayout(name, hosts) {
  const slug = name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-');
  const tabs = hosts.map((target, index) => ({
    id: `${slug}-tab-${index}`,
    kind: 'terminal',
    title: target,
    profile: { kind: 'ssh', target },
    offerReconnect: true,
  }));
  return {
    version: 1,
    root: { id: `${slug}-pane`, type: 'pane', tabs, activeTabId: tabs[0].id },
    activePaneId: `${slug}-pane`,
  };
}

add('settings', async () => {
  // Let the previews show each theme's own terminal colors.
  const page = await open({ lightTerminalScheme: '', darkTerminalScheme: '' });
  await page.locator('[aria-label="Settings"]').click();
  await wait(1200);
  await scrollDialogTop(page);
  await shot(page, 'settings');
  await page.close_();
});

// Show the import review with invented sessions. Stop before writing any hosts.
function importReview(vendor, name, content) {
  const screenshot = vendor.toLowerCase() + '-import';
  add(screenshot, async () => {
    const page = await open();
    await page.locator('[aria-label="Settings"]').click();
    await page.getByRole('tab', { name: 'Backup & import' }).click();
    await page.locator(`[data-setting="${vendor}"]`).getByRole('button', { name: 'Import hosts' }).click();
    const dialog = page.getByRole('dialog', { name: `Import from ${vendor}` });
    await dialog.locator('input[type=file]').setInputFiles({
      name, mimeType: 'text/plain', buffer: Buffer.from(content),
    });
    await dialog.getByRole('button', { name: /Import \d+ sessions/ }).waitFor();
    await wait(400);
    await shot(page, screenshot, { clip: await dialog.boundingBox() });
    await page.close_();
  });
}

importReview('MobaXterm', 'Lab.mxtsessions', `[Bookmarks]
SubRep=Lab
Build server=#109#0%build.lab.internal%22%ci%3
Database=#109#0%db.lab.internal%22%ops%%-1%-1%%bastion.lab.internal%22%ops
Windows desktop=#91#4%win.lab.internal%3389%admin
Design VM=#128#5%design.lab.internal%5900`);

importReview('SecureCRT', 'Lab.xml', String.raw`<VanDyke version="3.0">
  <key name="Sessions"><key name="Fabric">
    <key name="Leaf 1">
      <dword name="Is Session">1</dword>
      <string name="Protocol Name">SSH2</string>
      <string name="Hostname">leaf-01.lab.internal</string>
      <string name="User Button Bar Name">Fabric checks</string>
    </key>
    <key name="Console">
      <dword name="Is Session">1</dword>
      <string name="Protocol Name">Serial</string>
      <string name="Com Port">COM3</string>
      <dword name="Baud Rate">115200</dword>
    </key>
  </key></key>
  <key name="ButtonBarV5"><array name="Fabric checks">
    <string>SEND,show version\r,Version,,,0,1,</string>
    <string>SEND,show interface,Interfaces,,,0,1,</string>
  </array></key>
</VanDyke>`);

add('settings-x11', async () => {
  const page = await open();
  await page.locator('[aria-label="Settings"]').click();
  await wait(900);
  await page.getByRole('tab', { name: 'SSH', exact: true }).click();
  await wait(900);
  // X11 forwarding is a group of the SSH page: start the shot at its heading.
  await page.getByRole('heading', { name: 'X11 forwarding', exact: true }).evaluate((heading) =>
    heading.closest('section')?.scrollIntoView({ block: 'start' }),
  );
  await wait(300);
  await shot(page, 'settings-x11');
  await page.close_();
});

add('settings-terminal', async () => {
  const page = await open({ lightTerminalScheme: '', darkTerminalScheme: '' });
  await page.locator('[aria-label="Settings"]').click();
  await wait(900);
  await page.getByRole('tab', { name: 'Display', exact: true }).click();
  await wait(900);
  await scrollDialogTop(page);
  await shot(page, 'settings-terminal');
  await page.close_();
});

add('settings-highlighting', async () => {
  const page = await open({
    keywordHighlights: [
      { id: 'r1', keyword: 'ERROR', foreground: '#ffffff', background: '#dc2626', caseSensitive: true, wholeWord: true },
      { id: 'r2', keyword: 'WARN', foreground: '#1c1c21', background: '#f6c344', caseSensitive: true, wholeWord: true },
      { id: 'r3', keyword: 'timeout', foreground: '#ffffff', background: '#2563eb', caseSensitive: false, wholeWord: false },
    ],
  });
  await page.locator('[aria-label="Settings"]').click();
  await wait(900);
  await page.getByRole('tab', { name: 'Highlighting', exact: true }).click();
  await wait(900);
  await scrollDialogTop(page);
  await shot(page, 'settings-highlighting');
  await page.close_();
});

add('settings-logging', async () => {
  const page = await open();
  await page.locator('[aria-label="Settings"]').click();
  await wait(900);
  await page.getByRole('tab', { name: 'History & logging', exact: true }).click();
  await wait(1200);
  await scrollDialogTop(page);
  await shot(page, 'settings-logging');
  await page.close_();
});

add('tab-menu', async () => {
  const page = await open();
  await page.setViewportSize({ width: 1140, height: 700 });
  await connect(page, 'web-01');
  await page.locator('[aria-label="Session tabs"] [role="tab"]').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Send special key' }).hover();
  await page.getByRole('menu', { name: 'Send special key' }).waitFor();
  await wait(400);
  await shot(page, 'tab-menu', {
    keepPointer: true, clip: { x: 330, y: 54, width: 810, height: 610 },
  });
  await page.close_();
});

add('multi-exec', async () => {
  const page = await open();
  await connect(page, 'web-01');
  await page.keyboard.press('Control+Shift+ArrowRight');
  await wait(3000);
  await page.locator('[aria-label="Configure multi-execution"]').click();
  await wait(900);
  // Select both sessions so the popover shows the active state and the
  // save-as-group field rather than an empty checklist.
  await page.getByRole('button', { name: 'All live' }).click();
  await wait(900);
  await shot(page, 'multi-exec', { keepPointer: true });
  await page.close_();
});

add('shortcuts', async () => {
  const page = await open();
  await page.locator('[aria-label="Keyboard shortcuts"]').click();
  await wait(1200);
  await shot(page, 'shortcuts');
  await page.close_();
});

add('command-buttons', async () => {
  const page = await open({
    commandButtonGroups: [
      { id: 'default', name: 'Web servers' },
      { id: 'network', name: 'Network' },
      { id: 'troubleshooting', name: 'Troubleshooting' },
    ],
    commandButtons: [
      { id: 'a', label: 'status', command: 'status', sendEnter: true, color: 'green' },
      { id: 'b', label: 'tail access log', command: 'tailaccess', sendEnter: true, color: 'blue' },
      { id: 'c', label: 'disk', command: 'df -h', sendEnter: true },
      { id: 'd', label: 'restart edge', command: 'sudo systemctl restart edge', sendEnter: false, color: 'red' },
      { id: 'e', label: 'BGP summary', command: 'show bgp summary', sendEnter: true, groupId: 'network', color: 'purple' },
      { id: 'f', label: 'interfaces', command: 'show interfaces brief', sendEnter: true, groupId: 'network' },
      { id: 'g', label: 'ping gateway', command: 'ping -c 3 10.0.0.1', sendEnter: true, groupId: 'troubleshooting', color: 'orange' },
    ],
  });
  await connect(page, 'web-01');
  await run(page, 'status', 700);
  await shot(page, 'command-buttons');
  await page.close_();
});

add('terminal-search', async () => {
  const page = await open();
  await connect(page, 'web-01');
  await run(page, 'tailaccess', 800);
  await page.keyboard.press('Control+Shift+F');
  await wait(500);
  await page.keyboard.type('healthz', { delay: 40 });
  await wait(900);
  await shot(page, 'terminal-search');
  await page.close_();
});

add('host-key', async () => {
  // Forget the sandbox keys so trust-on-first-use has something to ask about,
  // and bring them back after: later shots expect their hosts to be known.
  const knownHosts = `${env.home}/.ssh/known_hosts`;
  const known = await fs.readFile(knownHosts, 'utf8');
  await fs.writeFile(knownHosts, '');
  try {
    const page = await open();
    await page.locator('[role="treeitem"][aria-label="build-01"]').first().click();
    await wait(2500);
    await shot(page, 'host-key');
    await page.close_();
  } finally {
    await fs.writeFile(knownHosts, known);
  }
});

add('auth-prompt', async () => {
  const page = await open();
  await page.locator('[role="treeitem"][aria-label="bastion"]').first().click();
  await wait(2500);
  // An earlier shot may have forgotten the sandbox key; get past that dialog so
  // this one shows the 2FA prompt it is about.
  const trust = page.getByRole('button', { name: 'Trust host' });
  if (await trust.isVisible().catch(() => false)) {
    await trust.click();
    await wait(2500);
  }
  await shot(page, 'auth-prompt');
  await page.close_();
});

add('launch-group', async () => {
  const page = await open();
  await page.locator('[role="treeitem"][aria-label="Production"]').first().click({ button: 'right' });
  await wait(500);
  await page.getByRole('menuitem', { name: /Launch/ }).first().click();
  await wait(900);
  await shot(page, 'launch-group');
  await page.close_();
});

add('history', async () => {
  const page = await open();
  // Give the list a session with something worth reading in it.
  await connect(page, 'web-01');
  await run(page, 'status', 700);
  await run(page, 'tailaccess', 900);
  await page.locator('[aria-label="Session history"]').click();
  await wait(2000);
  await page.getByText(/^web-01$/).nth(1).click().catch(() => undefined);
  await wait(1500);
  await shot(page, 'history');
  await page.close_();
});

// ---------------------------------------------------------------------------

let failures = 0;
for (const entry of shots) {
  if (ONLY && !new RegExp(ONLY).test(entry.name)) continue;
  process.stdout.write(`${THEME}: ${entry.name} … `);
  try {
    await entry.fn();
    console.log('ok');
  } catch (err) {
    failures++;
    console.log(`FAILED — ${err.message.split('\n')[0]}`);
  } finally {
    for (const context of openContexts) await context.close().catch(() => undefined);
    openContexts.clear();
  }
}

await browser.close();
await env.stop();
process.exit(failures ? 1 : 0);
