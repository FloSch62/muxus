// Run after pnpm build-docs. Serve the built files to Playwright without a server.
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright-core';

const site = path.resolve('site');
const origin = 'https://muxus.test';
const failures = [];
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--disable-gpu', '--disable-accelerated-video-decode'],
});

async function open(options) {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => failures.push(error.message));
  page.on('websocket', socket => failures.push(socket.url()));
  // A request the page's own policy stops never reaches the route below.
  page.on('console', message => {
    // A chapter that cannot find its next step says so and is left out.
    if (/Content Security Policy|The tour did not find/.test(message.text())) failures.push(message.text());
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/')) {
      failures.push(url.pathname);
      return route.abort();
    }
    if (url.origin !== origin) return route.abort();
    const file = path.join(site, url.pathname, url.pathname.endsWith('/') ? 'index.html' : '');
    assert.ok(file.startsWith(site + path.sep));
    return route.fulfill({ path: file });
  });
  await page.goto(origin);
  return page;
}

try {
  const page = await open({ viewport: { width: 1366, height: 900 } });
  const frame = page.frameLocator('iframe.muxus-frame');
  const app = frame.locator('#root');
  const panes = app.locator('.xterm-screen:visible');
  const tour = frame.locator('#tour:enabled');
  const next = frame.locator('#next');
  const command = async (line, expected) => {
    await panes.first().click();
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
    await app.locator('.xterm-rows:visible').first().filter({ hasText: expected }).waitFor();
  };

  await tour.waitFor();
  await panes.nth(1).waitFor();
  assert.equal(await app.locator('[aria-label="Session tabs"]').count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement.tagName !== 'IFRAME' && scrollY === 0), true);
  await command('pwd', '/home/deploy');

  // The tab menu must fit in the embedded workspace. Enter and leave a
  // submenu without dismissing the parent or sending keys to the terminal.
  const tab = app.locator('[data-muxus-tab][aria-selected="true"]').first();
  await tab.click({ button: 'right' });
  const menu = frame.getByRole('menu', { name: /Tab actions for/ });
  await menu.waitFor();
  assert.ok(await menu.evaluate(list => list.scrollHeight <= list.parentElement.clientHeight));
  const layout = menu.getByRole('menuitem', { name: 'Pane layout' });
  await layout.press('ArrowRight');
  const submenu = frame.getByRole('menu', { name: 'Pane layout' });
  await submenu.locator('[role="menuitem"]:focus').waitFor();
  await page.keyboard.press('Escape');
  await submenu.waitFor({ state: 'detached' });
  assert.ok(await layout.evaluate(item => item === document.activeElement));
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  assert.equal(await app.locator('.xterm-helper-textarea:focus').count(), 1);

  // The rail keeps the keyboard focus while its panels open.
  const rail = app.getByRole('navigation', { name: 'Sidebar' });
  await rail.getByRole('tab', { name: 'Hosts' }).press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await rail.locator('[aria-label="Source control"][aria-selected="true"]:focus').waitFor();
  await page.keyboard.press('Home');
  await rail.locator('[aria-label="Hosts"][aria-selected="true"]:focus').waitFor();

  // Pane layout joins the row on the first split and must not push the split buttons away.
  const left = async name => (await app.getByRole('button', { name }).first().boundingBox()).x;
  assert.ok(await left('Pane layout') < await left(/^Split right/));

  // The pointer passes through a tooltip to whatever it covers.
  await app.getByRole('button', { name: 'Pane layout' }).hover();
  const tooltip = frame.getByRole('tooltip', { name: 'Pane layout' });
  await tooltip.waitFor();
  assert.equal(await tooltip.evaluate(tip => {
    const { x, y, width, height } = tip.getBoundingClientRect();
    return tip.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  }), false);

  // The dialog waits for settings the demo's server has to know.
  await app.getByRole('button', { name: 'Add', exact: true }).click();
  await frame.getByRole('menuitem', { name: /^Add host/ }).click();
  const add = frame.getByRole('dialog', { name: 'Add host' });
  await add.getByRole('textbox', { name: 'Alias' }).fill('example');
  await add.locator('button:enabled', { hasText: /^Save$/ }).waitFor();
  await add.getByRole('button', { name: 'Cancel' }).click();
  await frame.getByRole('button', { name: /^Discard/ }).click();
  await frame.locator('.MuiDialog-root').first().waitFor({ state: 'detached' });

  // The tour plays in the client itself. Skip the time it leaves for looking.
  const bar = state => frame.locator(`#demo-bar[data-state="${state}"]`).waitFor();
  const chapter = name => frame.locator('#chapters').getByRole('button', { name }).click();
  const screens = app.locator('.xterm-rows:visible');
  await tour.click();
  await bar('playing');
  // It adds a host, drags the others beside it, swaps two and splits the row of tabs.
  await screens.filter({ hasText: 'deploy@web-04' }).waitFor();
  await app.getByRole('treeitem', { name: 'web-04', exact: true }).waitFor();
  await screens.nth(3).waitFor();
  await app.locator('[data-muxus-tab-view]').nth(1).waitFor({ timeout: 20000 });
  await chapter('Type once');
  await screens.filter({ hasText: 'runs edge 2.15.0' }).nth(3).waitFor();

  // Pausing holds the clock. A click in the client takes over, and play goes on.
  const played = () => frame.locator('#chapters [aria-current]').evaluate(item => item.style.getPropertyValue('--played'));
  const toggle = frame.locator('#toggle');
  await toggle.click();
  await bar('paused');
  const held = await played();
  await page.waitForTimeout(300);
  assert.equal(await played(), held);
  await toggle.click();
  await bar('playing');
  await panes.first().click();
  await bar('yours');
  await toggle.click();
  await bar('playing');

  await chapter('Files');
  await frame.getByText('Saved docker-compose.yml', { exact: true }).waitFor();
  await screens.filter({ hasText: 'LOG_LEVEL: debug' }).waitFor();
  await chapter('Jump');
  await screens.filter({ hasText: /root@edge.*icat p95\.png/ }).waitFor();
  await chapter('Monitor');
  await app.getByText('This computer', { exact: true }).waitFor();
  await next.click();
  await bar('done');
  const install = await frame.locator('#install').evaluate(link => link.href);
  assert.equal(install, origin + '/install/');

  // By hand: the tour says what to do, watches for it, and shows it when asked.
  const hand = frame.locator('#hand');
  const asks = text => frame.locator('#demo-bar[data-state=trying] .caption p', { hasText: text }).waitFor();
  await hand.click();
  await asks('Press +');
  // Clicking while Hosts slides in can scroll the outer page past the demo dialog.
  await app.getByRole('tabpanel', { name: 'Hosts' }).evaluate(async panel => {
    await Promise.all(panel.getAnimations().map(animation => animation.finished));
  });
  await app.getByRole('button', { name: 'Add', exact: true }).click();
  await frame.getByRole('menuitem', { name: /^Add host/ }).click();
  await asks('Type a name');
  await add.getByRole('textbox', { name: 'Alias' }).fill('shop-9');
  await add.getByRole('button', { name: 'Save & connect' }).click();
  await asks('Drag web-01');
  await app.getByRole('treeitem', { name: 'web-01', exact: true })
    .dragTo(app.locator('[data-muxus-canvas]'), { targetPosition: { x: 90, y: 200 } });
  await asks('Two more');
  await hand.click();
  await bar('showing');
  await screens.nth(3).waitFor();
  await asks('Drag one pane');
  await chapter('Files');
  await asks('Drag the folder icon');
  await hand.click();
  await asks('Open docker-compose.yml');
  await app.locator('.file-name[title="docker-compose.yml"]:visible').click();
  await asks('Change LOG_LEVEL');
  await hand.click();
  // Whoever types ahead of the text has done that step as well.
  await frame.getByText('Saved docker-compose.yml', { exact: true }).waitFor();
  await panes.first().click();
  await page.keyboard.type('grep LOG docker-compose.yml');
  await page.keyboard.press('Enter');
  await asks('Type edge');
  await frame.locator('#stop').click();
  await bar('idle');

  // Exercise the real editor, its Save action and the same host in xterm.
  const text = 'demo-file-check';
  const editor = app.locator('.monaco-editor .view-lines').first();
  await editor.filter({ hasText: 'LOG_LEVEL' }).click({ position: { x: 90, y: 12 } });
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(text);
  await editor.filter({ hasText: text }).waitFor();
  await app.getByRole('button', { name: 'Save this file' }).click();
  await editor.filter({ hasText: text }).waitFor();
  await command('cat docker-compose.yml', text);
  await frame.locator('#expand').click();
  await page.locator('.muxus-frame.is-expanded').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.muxus-frame.is-expanded').waitFor({ state: 'detached' });

  await frame.locator('#reset').click();
  await panes.nth(1).waitFor();
  await command('cat README.md', 'Front-end node');
  await page.keyboard.press('Control+Shift+ArrowRight');
  await panes.nth(2).waitFor();
  await page.locator('.muxus-intro').getByText('Quickstart').click();
  await page.locator('article a[href$="#demo"]').click();
  await tour.waitFor();
  await panes.nth(1).waitFor();
  assert.equal(await panes.count(), 2);

  const mobile = await open({
    viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, colorScheme: 'dark',
  });
  const small = mobile.frameLocator('.muxus-frame');
  await small.locator('#tour:enabled').waitFor();
  assert.equal(await small.locator('.xterm-screen:visible').count(), 1);
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const last = await small.getByRole('button', { name: 'Enter focus mode' }).boundingBox();
  assert.ok(last.x + last.width <= 375);
  const demo = await mobile.locator('.muxus-frame').boundingBox();
  for (const id of ['tour', 'hand', 'reset', 'expand']) {
    const button = await small.locator(`#${id}`).boundingBox();
    assert.ok(button.x >= demo.x && button.x + button.width <= demo.x + demo.width, id);
  }
  await small.locator('#tour').tap();
  await small.locator('.xterm-rows:visible').filter({ hasText: 'deploy@web-04' }).waitFor();
  await small.locator('#chapters').getByRole('button', { name: 'Files' }).tap();
  await small.locator('.monaco-editor .view-lines').first().waitFor();
  const title = await small.locator('.caption h2').boundingBox();
  const controls = await small.locator('.controls').boundingBox();
  assert.ok(title.x + title.width <= controls.x && controls.x + controls.width <= 375);
  await small.locator('#stop').tap();
  assert.equal(await small.locator('#chapters').isVisible(), false);
  await small.locator('#tour').waitFor();

  const fallback = await open({ javaScriptEnabled: false });
  assert.equal(await fallback.locator('#demo video').isVisible(), true);
  assert.deepEqual(failures, []);
  console.log('Docs demo passed on desktop, mobile and without JavaScript.');
} finally {
  await browser.close();
}
