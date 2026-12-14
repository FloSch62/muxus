// CHROME=/path/to/chrome node --test hack/terminal-graphics.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';

const xterm = path.resolve(import.meta.dirname, '../client/node_modules/@xterm');

// Exercise the installed bundles, including the actual tiles painted on the
// canvas. A deleted tile can be absent from storage but still cover new text.
for (const webgl of [false, true]) {
  await test(`scroll inline graphics with the ${webgl ? 'WebGL' : 'DOM'} renderer`, async (t) => {
    const browser = await chromium.launch({
      executablePath: process.env.CHROME,
      args: ['--enable-unsafe-swiftshader'],
    });
    t.after(() => browser.close());
    for (const deviceScaleFactor of [1.1, 1.25]) {
      const page = await browser.newPage({ deviceScaleFactor });
      await page.setContent('<div id="terminal"></div>');
      await page.addStyleTag({ path: path.join(xterm, 'xterm/css/xterm.css') });
      for (const name of ['xterm', 'addon-image', 'addon-webgl']) {
        await page.addScriptTag({ path: path.join(xterm, name, 'lib', name + '.js') });
      }

      const errors = await page.evaluate(async (gpu) => {
        const term = new Terminal({ allowProposedApi: true, cols: 100, rows: 25, fontSize: 14, lineHeight: 1.2 });
        const images = new ImageAddon.ImageAddon();
        term.loadAddon(images);
        term.open(document.querySelector('#terminal'));
        if (gpu) term.loadAddon(new WebglAddon.WebglAddon());
        const graphics = (command, data = '') => `\x1b_G${command},q=2;${data}\x1b\\`;
        const place = (rows, send) => send
          ? graphics(`a=T,i=1,C=1,c=60,r=${rows},f=24,s=1,v=1`, '/wAA')
          : graphics(`a=p,i=1,C=1,c=60,r=${rows}`);
        const remove = (selector) => graphics(`a=d,d=${selector},i=1`);
        const errors = [];
        async function frame(name, top, rows, data) {
          const output = `\x1b[?2026h\x1b[${top + 1};3H${data}\x1b[?2026l`;
          await new Promise((resolve) => term.write(output, resolve));
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const canvas = document.querySelector('.xterm-image-layer-top');
          const ctx = canvas?.getContext('2d');
          const { width, height } = term.dimensions.css.cell;
          for (let y = 0; y < term.rows; y++) {
            const visible = y >= top && y < top + rows;
            const pixel = ctx?.getImageData(Math.floor(5 * width), Math.floor((y + 0.5) * height), 1, 1).data;
            if (visible ? pixel?.[0] !== 255 || pixel[3] !== 255 : pixel?.[3]) {
              errors.push(`${name} row ${y} has unexpected pixels ${pixel}`);
            }
          }
          if (images.getImageAtBufferCell(62, top) || images.getImageAtBufferCell(2, top + rows)) {
            errors.push(`${name} stored tiles outside the requested rectangle`);
          }
        }
        // The application sends a new bitmap at a viewport edge, but only
        // moves its placement while the entire image stays in the viewport.
        await frame('initial', 0, 17, '\x1b[?1049h\x1b[1;3H' + place(17, true));
        await frame('crop', 0, 14, remove('I') + place(14, true));
        await frame('move down', 4, 14, remove('i') + place(14, false));
        await frame('move up', 1, 14, remove('a') + place(14, false));
        await frame('release', 0, 0, remove('I') + place(14, false));
        term.dispose();
        return errors;
      }, webgl);
      assert.deepEqual(errors, [], `device scale ${deviceScaleFactor}`);
      await page.close();
    }
  });
}
