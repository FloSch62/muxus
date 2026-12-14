// Run from the repo root after recording the dark tour.
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const dither = await readFile('overrides/partials/muxus-dither.svg', 'utf8');
const data = async file => (await readFile(file)).toString('base64');
const font = await data('client/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2');
const logo = await data('docs/assets/muxus.svg');
const poster = await data('docs/assets/screenshots/tour-dark-poster.png');
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<!doctype html>
    <body data-md-color-scheme="slate">
      <main class="md-main md-typeset">
        ${dither}
        <div class="muxus-intro">
          <h1><img src="data:image/svg+xml;base64,${logo}" alt="">Muxus</h1>
          <p>SSH, SFTP, Telnet, serial, RDP and VNC in a tiling terminal interface.</p>
          <small>Free and open source for Windows, macOS and Linux</small>
        </div>
        <div class="muxus-preview"><img src="data:image/png;base64,${poster}" alt=""></div>
      </main>
    </body>`);
  await page.addStyleTag({ path: 'docs/assets/stylesheets/demo.css' });
  await page.addStyleTag({ content: `
    @font-face { font-family: Inter; src: url(data:font/woff2;base64,${font}); }
    html { font: 20px Inter; --md-default-bg-color: #0c0d12; }
    body { margin: 0; background: var(--md-default-bg-color); }
    .md-main { height: 630px; }
    .md-typeset .muxus-dither {
      top: 0;
      left: -8%;
      width: 116%;
      height: 24rem;
      mask-image: linear-gradient(90deg, black 18%, transparent 25%, transparent 75%, black 82%);
    }
    .md-typeset .muxus-intro { padding: 26px 0 26px; }
    .md-typeset .muxus-intro h1 { font-size: 74px; }
    .md-typeset .muxus-intro p { margin: 8px 0; font-size: 22px; }
    .muxus-intro small { font-size: 17px; color: #b7c3dc; }
    .md-typeset .muxus-preview { width: 974px; }
    .muxus-preview img { width: 100%; }
  ` });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'docs/assets/social-card.png' });
} finally {
  await browser.close();
}
