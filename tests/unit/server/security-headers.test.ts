import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../../server/src/app.js';
import { resolveConfig } from '../../../server/src/config.js';

const TOKEN = 'security-header-test-token';
let app: Awaited<ReturnType<typeof buildApp>>['app'];

beforeEach(async () => {
  ({ app } = await buildApp(
    resolveConfig({
      token: TOKEN,
      databasePath: ':memory:',
      openBrowser: false,
      prettyLogs: false,
      staticRoot: '/path/that/does/not/exist',
    }),
  ));
});

afterEach(async () => {
  await app.close();
});

describe('security headers', () => {
  it('permits xterm WebAssembly without enabling general script evaluation', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/app/info',
      headers: { authorization: `Bearer ${TOKEN}` },
    });

    const policy = response.headers['content-security-policy'];
    expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(policy).not.toMatch(/(?:^|[\s;])'unsafe-eval'(?:[\s;]|$)/);
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('lets a file preview play and frame the file it holds, and nothing from elsewhere', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/app/info',
      headers: { authorization: `Bearer ${TOKEN}` },
    });

    const policy = String(response.headers['content-security-policy']);
    const directive = (name: string) => policy.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name} `));
    // Sound and video play from the bytes the preview fetched; a PDF is framed from them.
    expect(directive('media-src')).toBe("media-src 'self' blob:");
    expect(directive('frame-src')).toBe("frame-src 'self' blob:");
    // Plugins stay off, and nobody else frames Muxus.
    expect(directive('object-src')).toBe("object-src 'none'");
    expect(directive('frame-ancestors')).toBe("frame-ancestors 'none'");
  });

  it('gives the page the same file preview sources in its own policy', async () => {
    const html = await readFile(new URL('../../../client/index.html', import.meta.url), 'utf8');
    const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';

    expect(policy).toContain("media-src 'self' blob:");
    expect(policy).toContain("frame-src 'self' blob:");
    expect(policy).toContain("object-src 'none'");
  });

  it('lets Muxus frame only the containerlab viewer, and only itself', async () => {
    const viewer = await app.inject({ method: 'GET', url: '/vendor/clab-viewer/viewer.html?parentOrigin=x' });
    expect(viewer.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(viewer.headers['x-frame-options']).toBe('SAMEORIGIN');

    const page = await app.inject({ method: 'GET', url: '/vendor/other/viewer.html' });
    expect(page.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(page.headers['x-frame-options']).toBe('DENY');
  });
});
