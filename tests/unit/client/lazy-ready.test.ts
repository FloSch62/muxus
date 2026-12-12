import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { lazyReady, remembering } from '../../../client/src/lazy-ready.js';

// React as the client has it: the tests have none of their own.
const client = createRequire(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../client/package.json'),
);
const { createElement, Suspense } = client('react') as typeof import('../../../client/node_modules/@types/react');
const { renderToStaticMarkup } = client('react-dom/server') as {
  renderToStaticMarkup: (element: unknown) => string;
};

const Hello = ({ name }: { name: string }) => createElement('p', null, `hello ${name}`);
const shown = (Component: ReturnType<typeof lazyReady<{ Hello: typeof Hello }, { name: string }>>) =>
  renderToStaticMarkup(
    createElement(Suspense, { fallback: createElement('i', null, 'loading') }, createElement(Component, { name: 'you' })),
  );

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

describe('a lazy component whose code is fetched ahead', () => {
  it('is rendered at once, with no fallback, when its code is there', async () => {
    const load = remembering(async () => ({ Hello }));
    const Ready = lazyReady(load, (module) => module.Hello);
    await load();

    expect(shown(Ready)).toBe('<p>hello you</p>');
  });

  it('waits behind the fallback like any lazy component when it is not', () => {
    const fetched = vi.fn(async () => ({ Hello }));
    const Ready = lazyReady(remembering(fetched), (module) => module.Hello);

    expect(shown(Ready)).toBe('<i>loading</i>');
    // Showing it is what asked for the code.
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('asks for nothing until it is shown', () => {
    const fetched = vi.fn(async () => ({ Hello }));

    lazyReady(remembering(fetched), (module) => module.Hello);

    expect(fetched).not.toHaveBeenCalled();
  });
});
