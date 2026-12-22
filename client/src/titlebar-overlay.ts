import { APP_THEMES, type AppTheme } from './appearance.js';
import { layout, titleBarColors } from './theme.js';

export type TitleBarDimmer = {
  /** Track the backdrop's opacity frame by frame while it fades. */
  follow(backdrop: HTMLElement): void;
  /** The backdrop is fully shown. */
  settle(): void;
  /** The backdrop is gone. */
  release(): void;
};

let currentTheme: AppTheme = APP_THEMES.light[0];
let currentHeight: number = layout.topBarHeight;
const backdropOpacities = new Map<object, number>();
let lastApplied: string | undefined;

const platform = window.muxusDesktop?.platform;

/** Whether native window buttons sit on top of the page, where no backdrop reaches them. */
export const dimsTitleBar = platform !== undefined && platform !== 'darwin';

// On Linux the native overlay background is transparent: the web AppBar and
// modal backdrop show through and dim in the same compositor frame as the
// rest of the page, so only the glyph color has to track the backdrop fade.
// Other platforms paint an opaque box, so both colors track the fade there.
const transparentBackground = platform === 'linux';

function applyTitleBarOverlay() {
  const colors = titleBarColors(currentTheme, backdropOpacities.values());
  if (transparentBackground) colors.color = '#00000000';
  const key = `${colors.color}|${colors.symbolColor}|${currentHeight}`;
  if (key === lastApplied) return;
  lastApplied = key;
  window.muxusDesktop?.setTitleBarOverlay({ ...colors, height: currentHeight });
}

export function setTitleBarTheme(theme: AppTheme) {
  currentTheme = theme;
  applyTitleBarOverlay();
}

export function setTitleBarHeight(height: number) {
  currentHeight = height;
  applyTitleBarOverlay();
}

/** One dimmer per visible modal backdrop; stacked backdrops darken together, as on the page. */
export function createTitleBarDimmer(): TitleBarDimmer {
  const key = {};
  let frame = 0;
  const set = (opacity: number) => {
    backdropOpacities.set(key, opacity);
    applyTitleBarOverlay();
  };
  return {
    follow(backdrop) {
      cancelAnimationFrame(frame);
      const step = () => {
        set(Number(getComputedStyle(backdrop).opacity));
        frame = requestAnimationFrame(step);
      };
      step();
    },
    settle() {
      cancelAnimationFrame(frame);
      set(1);
    },
    release() {
      cancelAnimationFrame(frame);
      if (backdropOpacities.delete(key)) applyTitleBarOverlay();
    },
  };
}
