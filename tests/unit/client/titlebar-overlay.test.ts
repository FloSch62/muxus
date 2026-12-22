import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_THEMES } from '../../../client/src/appearance.js';

// The client's own copies: the tests have no React of their own.
const client = createRequire(new URL('../../../client/package.json', import.meta.url));
const { createElement } = client('react') as typeof import('../../../client/node_modules/@types/react');
const { renderToStaticMarkup } =
  client('react-dom/server') as typeof import('../../../client/node_modules/@types/react-dom/server');

type Overlay = { color: string; symbolColor: string; height: number };
type Platform = 'win32' | 'linux' | 'darwin';

const light = APP_THEMES.light[0];
const dark = APP_THEMES.dark[0];

let applied: Overlay[];
let frames: Map<number, () => void>;

/** The title bar module as a window of its own loads it, on a platform or in a browser. */
async function load(platform?: Platform) {
  applied = [];
  const muxusDesktop = { platform, setTitleBarOverlay: (options: Overlay) => applied.push(options) };
  vi.stubGlobal('window', platform ? { muxusDesktop } : {});
  vi.resetModules();
  const overlay = await import('../../../client/src/titlebar-overlay.js');
  overlay.setTitleBarTheme(light);
  applied.length = 0;
  return overlay;
}

/** A backdrop whose fade the test moves on by hand. */
const backdrop = (opacity: number) => ({ opacity: String(opacity) }) as unknown as HTMLElement & { opacity: string };

function nextFrame() {
  const due = [...frames.values()];
  frames.clear();
  for (const step of due) step();
}

const red = (hex: string) => parseInt(hex.slice(1, 3), 16);
const shade = (hex: string, factor: number) => Math.round(red(hex) * factor);

beforeEach(() => {
  frames = new Map();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (step: () => void) => {
    frames.set(++id, step);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => frames.delete(frame));
  vi.stubGlobal('getComputedStyle', (node: { opacity: string }) => ({ opacity: node.opacity }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('../../../client/node_modules/@mui/material/Fade/index.mjs');
});

describe('the window buttons under a dialog', () => {
  it('follows the backdrop in and out, and ends at the exact colors', async () => {
    const { createTitleBarDimmer } = await load('win32');
    const dimmer = createTitleBarDimmer();
    const node = backdrop(0);
    dimmer.follow(node);
    expect(applied).toEqual([]);
    node.opacity = '0.4';
    nextFrame();
    expect(red(applied.at(-1)!.color)).toBe(shade(light.sidebar, 0.8));
    // A frame in which nothing changed costs no call.
    nextFrame();
    expect(applied).toHaveLength(1);
    dimmer.settle();
    expect(red(applied.at(-1)!.color)).toBe(shade(light.sidebar, 0.5));
    expect(red(applied.at(-1)!.symbolColor)).toBe(shade(light.text, 0.5));
    expect(frames.size).toBe(0);

    dimmer.follow(backdrop(1));
    expect(applied).toHaveLength(2);
    dimmer.release();
    expect(applied.at(-1)).toMatchObject({ color: light.sidebar, symbolColor: light.text });
    expect(frames.size).toBe(0);
  });

  it('darkens for each of two stacked dialogs, as the page does', async () => {
    const { createTitleBarDimmer } = await load('win32');
    const [first, second] = [createTitleBarDimmer(), createTitleBarDimmer()];
    first.settle();
    second.settle();
    expect(red(applied.at(-1)!.color)).toBe(shade(light.sidebar, 0.25));
    first.release();
    expect(red(applied.at(-1)!.color)).toBe(shade(light.sidebar, 0.5));
    second.release();
    expect(applied.at(-1)!.color).toBe(light.sidebar);
    // Released twice, as when a dialog that has faded out is unmounted.
    applied.length = 0;
    second.release();
    expect(applied).toEqual([]);
  });

  it('stays dimmed through a change of theme and of height', async () => {
    const { createTitleBarDimmer, setTitleBarHeight, setTitleBarTheme } = await load('win32');
    createTitleBarDimmer().settle();
    setTitleBarTheme(dark);
    expect(red(applied.at(-1)!.color)).toBe(shade(dark.sidebar, 0.5));
    setTitleBarHeight(32);
    expect(applied.at(-1)).toMatchObject({ height: 32 });
    expect(red(applied.at(-1)!.color)).toBe(shade(dark.sidebar, 0.5));
  });

  it('dims only the glyphs on Linux, where the page shows through', async () => {
    const { createTitleBarDimmer, dimsTitleBar } = await load('linux');
    expect(dimsTitleBar).toBe(true);
    createTitleBarDimmer().settle();
    expect(applied.at(-1)!.color).toBe('#00000000');
    expect(red(applied.at(-1)!.symbolColor)).toBe(shade(light.text, 0.5));
  });

  it('is left alone on macOS and in a browser', async () => {
    expect((await load('darwin')).dimsTitleBar).toBe(false);
    expect((await load()).dimsTitleBar).toBe(false);
  });
});

describe('the backdrop of a dialog', () => {
  type FadeProps = Record<'onEnter' | 'onEntered' | 'onExit' | 'onExited', (node: HTMLElement) => void>;

  async function rendered(props: Record<string, unknown>): Promise<FadeProps> {
    let seen: FadeProps | undefined;
    vi.doMock('../../../client/node_modules/@mui/material/Fade/index.mjs', () => ({
      default: (fade: FadeProps) => {
        seen = fade;
        return null;
      },
    }));
    const { BackdropFade } = await import('../../../client/src/components/BackdropFade.js');
    renderToStaticMarkup(createElement(BackdropFade as never, props as never));
    return seen!;
  }

  it('takes the window buttons along and still calls the handlers it was given', async () => {
    await load('win32');
    const handlers = { onEnter: vi.fn(), onEntered: vi.fn(), onExit: vi.fn(), onExited: vi.fn() };
    const fade = await rendered({ in: true, ownerState: { invisible: false }, ...handlers });
    fade.onEnter(backdrop(0.5));
    expect(red(applied.at(-1)!.color)).toBe(shade(light.sidebar, 0.75));
    fade.onEntered(backdrop(1));
    expect(red(applied.at(-1)!.color)).toBe(shade(light.sidebar, 0.5));
    fade.onExit(backdrop(0.5));
    expect(red(applied.at(-1)!.color)).toBe(shade(light.sidebar, 0.75));
    fade.onExited(backdrop(0));
    expect(applied.at(-1)!.color).toBe(light.sidebar);
    for (const handler of Object.values(handlers)) expect(handler).toHaveBeenCalledOnce();
  });

  it('does nothing for the invisible one of a menu', async () => {
    await load('win32');
    const fade = await rendered({ in: true, ownerState: { invisible: true } });
    expect(fade.onEnter).toBeUndefined();
    expect(applied).toEqual([]);
  });
});
