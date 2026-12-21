import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOMImplementation, type Element as XmlElement } from '@xmldom/xmldom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyReady, remembering } from '../../../client/src/lazy-ready.js';

// React as the client has it: the tests have none of their own.
const client = createRequire(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../client/package.json'),
);
const { createElement } = client('react') as typeof import('../../../client/node_modules/@types/react');

interface Root {
  render(element: unknown): void;
  unmount(): void;
}
// Loaded while there is no page yet, so that it does not try out what a browser's can do.
const { createRoot } = client('react-dom/client') as {
  createRoot: (container: unknown, options: { onUncaughtError: (error: unknown) => void }) => Root;
};

const Hello = ({ name }: { name: string }) => createElement('p', null, `hello ${name}`);
const loading = createElement('i', null, 'loading');

let page: XmlElement;
let root: Root;
const failures: unknown[] = [];

beforeEach(() => {
  // As much of a page as React needs to render into: a tree of nodes that takes listeners.
  const document = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  page = document.documentElement!;
  for (const node of [document, page]) Object.assign(node, { addEventListener: () => undefined });
  vi.stubGlobal('window', { document, HTMLIFrameElement: class {} });
  vi.stubGlobal('document', document);
  failures.length = 0;
  root = createRoot(page, { onUncaughtError: (error) => failures.push(error) });
});

// The page stays for what React still does after it: every test file has a process of its own.
afterEach(() => root.unmount());

/** What the page shows after React had `ms` to render. */
const shown = async (ms = 30) => {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return page.textContent;
};

describe('a loader that remembers', () => {
  it('says what it loaded once that has arrived, and nothing before', async () => {
    const load = remembering(async () => ({ value: 1 }));

    expect(load.loaded()).toBeUndefined();
    const module = await load();

    expect(module).toEqual({ value: 1 });
    expect(load.loaded()).toBe(module);
  });

  it('remembers nothing of a load that failed', async () => {
    const load = remembering(vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ value: 2 }));

    await expect(load()).rejects.toThrow('offline');
    expect(load.loaded()).toBeUndefined();
    await load();
    expect(load.loaded()).toEqual({ value: 2 });
  });
});

describe('a component whose code is loaded when it is needed', () => {
  it('is rendered at once, with no fallback, when its code is there', async () => {
    const fetched = vi.fn(async () => ({ Hello }));
    const load = remembering(fetched);
    const Ready = lazyReady(load, (module) => module.Hello);
    const Fallback = vi.fn(() => loading);
    await load();

    root.render(createElement(Ready, { name: 'you', fallback: createElement(Fallback) }));

    expect(await shown()).toBe('hello you');
    expect(Fallback).not.toHaveBeenCalled();
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('shows the fallback until its code arrives, and not a moment longer', async () => {
    let arrive!: (module: { Hello: typeof Hello }) => void;
    const Ready = lazyReady(
      remembering(() => new Promise<{ Hello: typeof Hello }>((resolve) => { arrive = resolve; })),
      (module) => module.Hello,
    );

    root.render(createElement(Ready, { name: 'you', fallback: loading }));
    expect(await shown()).toBe('loading');

    arrive({ Hello });
    expect(await shown()).toBe('hello you');
  });

  it('leaves what is beside it alone while it loads', async () => {
    const Ready = lazyReady(remembering(() => new Promise<{ Hello: typeof Hello }>(() => undefined)), (module) => module.Hello);

    root.render([createElement('b', { key: 'beside' }, 'still here'), createElement(Ready, { key: 'loading', name: 'you' })]);

    expect(await shown()).toBe('still here');
  });

  it('hands a failed load to the error boundary, and loads again after it', async () => {
    const fetched = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ Hello });
    const Ready = lazyReady<{ Hello: typeof Hello }, { name: string }>(remembering(fetched), (module) => module.Hello);

    root.render(createElement(Ready, { name: 'you' }));
    expect(await shown()).toBe('');
    expect(failures).toEqual([new Error('offline')]);

    root.render(createElement(Ready, { name: 'you' }));
    expect(await shown()).toBe('hello you');
  });

  it('asks for nothing until it is shown', () => {
    const fetched = vi.fn(async () => ({ Hello }));

    lazyReady(remembering(fetched), (module) => module.Hello);

    expect(fetched).not.toHaveBeenCalled();
  });
});
