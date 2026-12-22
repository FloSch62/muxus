import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '@mui/material/styles';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { ImageAddon } from '@xterm/addon-image';
import { SearchAddon } from '@xterm/addon-search';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import type { WebglAddon } from '@xterm/addon-webgl';
import type { PastePacing } from '@muxus/shared';
import { listedHostFor } from '@muxus/shared';
import { useSavedHostProfiles, useSshConfig } from '../../api/queries.js';
import { IS_MAC } from '../../platform.js';
import { showToast } from '../../state/toast.js';
import {
  terminalFontStack,
  terminalSchemeIdForMode,
  useCustomTerminalSchemes,
  usePrefsStore,
} from '../../state/prefs.js';
import type { SessionTab } from '../../state/tabs.js';
import {
  terminalColorForHost,
  terminalSchemeIdForHost,
  TERMINAL_MINIMUM_CONTRAST_RATIO,
  terminalScheme,
  themeWithColorOverrides,
} from '../../terminal/palette.js';
import { loadWebglAddon } from '../../lazy-features.js';
import { usePaneSurfaceStore } from '../../state/pane-surface.js';
import { themeColors } from '../../terminal/terminal-colors.js';
import { loadTerminalFonts } from './terminal-fonts.js';
import {
  attachKeywordHighlighter,
  resolveKeywordHighlights,
  type KeywordHighlighter,
} from '../../terminal/keyword-highlighting.js';
import { altClickMovesCursorForFileLinkActivation } from '../../terminal/file-link-activation.js';
import { attachFindHighlights, type FindHighlights } from '../../terminal/find-highlights.js';
import { hostPastePacing } from '../../terminal/paste-pacing.js';
import { hostTerminalInputModes, type TerminalInputModes } from '../../terminal/input-modes.js';
import { shouldFitTerminal } from '../../terminal/terminal-fit.js';
import { pinnedSizeNoted } from '../../terminal/pinned-size.js';
import { heldOptionIsMeta, watchOptionKeys } from '../../terminal/mac-option-key.js';

const MIN_FONT_SIZE = 6;
const MAX_FONT_SIZE = 40;
const ACTIVE_IMAGE_STORAGE_MB = 64;
const BACKGROUND_IMAGE_STORAGE_MB = 16;
/** Quiet period a container size has to hold before the terminal refits. */
const RESIZE_SETTLE_MS = 90;

/** How long a session waits for the fonts its size is measured with. */
const FONTS_TIMEOUT_MS = 1_000;

/**
 * Re-measure the cell after a webfont arrives. xterm measures only on open,
 * on a font option change and on resize, so a terminal opened while Chromium
 * still showed the fallback face keeps that face's cell size — WebGL then
 * squeezes every glyph into it. Assigning the same value is ignored, so the
 * family is nudged and restored; both fire synchronously before any paint.
 */
function remeasureCells(term: Terminal): void {
  const family = term.options.fontFamily ?? '';
  term.options.fontFamily = `${family} `;
  term.options.fontFamily = family;
}

/** One warning per page load: the failure is machine-wide, not per-terminal. */
let webglUnavailableWarned = false;

export type TerminalDisplay = ReturnType<typeof useTerminalDisplay>;

/** Per-tab state kept across reconnects. A generation mounts a fresh terminal into the same container. */
export function useTerminalDisplay(tab: SessionTab) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  /** Set once a terminal a server keeps is attached: the server is told this window's colors. */
  const rexColorsRef = useRef(false);
  /**
   * The size the server gives this terminal, where that is not the size that
   * fits here. tmux decides how large a pane is: another client of its
   * session may be the one that says, and panes of one window share its room.
   */
  const pinRef = useRef<{ cols: number; rows: number } | null>(null);
  /** The size last asked of the server on the socket that is open. */
  const wantedRef = useRef<{ cols: number; rows: number } | null>(null);
  const findHighlightsRef = useRef<FindHighlights | null>(null);
  const imageRef = useRef<ImageAddon | null>(null);
  const webglAddonRef = useRef<WebglAddon | null>(null);
  const keywordHighlighterRef = useRef<KeywordHighlighter | null>(null);
  /** Per-tab zoom offset added to the preference font size. */
  const zoomRef = useRef(0);
  const theme = useTheme();
  /** The size the server gives the terminal, and whether it differs enough from the pane's to say so. */
  const [pinned, setPinned] = useState<{ cols: number; rows: number; noted: boolean } | null>(null);
  const showPinned = useCallback((pin: { cols: number; rows: number } | null, fits: { cols: number; rows: number } | undefined) => {
    const next = pin ? { ...pin, noted: pinnedSizeNoted(pin, fits) } : null;
    setPinned((current) =>
      current?.cols === next?.cols && current?.rows === next?.rows && current?.noted === next?.noted ? current : next,
    );
  }, []);
  const [searchResult, setSearchResult] = useState({ resultIndex: -1, resultCount: 0 });
  const applicationSchemeId = usePrefsStore((prefs) =>
    terminalSchemeIdForMode(prefs, theme.palette.mode),
  );
  const customSchemes = useCustomTerminalSchemes();
  const fontColor = usePrefsStore((s) => s.fontColor);
  const backgroundColor = usePrefsStore((s) => s.backgroundColor);
  const globalKeywordHighlights = usePrefsStore((s) => s.keywordHighlights);
  const keywordHighlightProfiles = usePrefsStore((s) => s.keywordHighlightProfiles);
  const { data: sshConfig } = useSshConfig(tab.profile.kind === 'ssh' && tab.profile.useConfig !== false);
  const savedProfileId =
    tab.profile.kind === 'ssh' ||
    tab.profile.kind === 'telnet' ||
    tab.profile.kind === 'serial'
      ? tab.profile.profileId
      : undefined;
  const { data: savedHosts } = useSavedHostProfiles(!!savedProfileId);
  const hostMetadata = useMemo(() => {
    if (savedProfileId) {
      return savedHosts?.profiles.find((profile) => profile.id === savedProfileId)
        ?.metadata;
    }
    if (tab.profile.kind !== 'ssh' || tab.profile.useConfig === false) return undefined;
    return listedHostFor(sshConfig?.hosts ?? [], tab.profile.target)?.metadata;
  }, [sshConfig, savedHosts, savedProfileId, tab.profile]);
  // Pastes read the host's pacing when they happen, not when the session opened.
  const hostMetadataRef = useRef(hostMetadata);
  useEffect(() => {
    hostMetadataRef.current = hostMetadata;
  }, [hostMetadata]);
  // A title the far end sets is checked against the hosts listed by then.
  const sshHostsRef = useRef(sshConfig?.hosts);
  useEffect(() => {
    sshHostsRef.current = sshConfig?.hosts;
  }, [sshConfig]);
  const currentPastePacing = (): PastePacing =>
    hostPastePacing(usePrefsStore.getState(), hostMetadataRef.current);
  // Keys and echo follow the host's setting live, like its pacing.
  const currentInputModes = (): TerminalInputModes =>
    hostTerminalInputModes(hostMetadataRef.current);
  const implicitCr = hostMetadata?.implicitCr === true;
  const schemeId = terminalSchemeIdForHost(
    applicationSchemeId,
    hostMetadata?.terminalScheme,
    customSchemes,
  );
  const scheme = terminalScheme(schemeId, customSchemes);
  const effectiveFontColor = terminalColorForHost(
    fontColor,
    hostMetadata?.terminalFontColor,
  );
  const effectiveBackgroundColor = terminalColorForHost(
    backgroundColor,
    hostMetadata?.terminalBackgroundColor,
  );
  const terminalTheme = useMemo(
    () => themeWithColorOverrides(
      scheme.theme,
      effectiveFontColor,
      effectiveBackgroundColor,
    ),
    [scheme, effectiveFontColor, effectiveBackgroundColor],
  );
  // The pane's sheet takes the terminal's background, so the screen runs to
  // the sheet's own edge instead of sitting in it as a second frame.
  const setPaneSurface = usePaneSurfaceStore((state) => state.set);
  const surfaceColor = terminalTheme.background;
  useEffect(() => {
    setPaneSurface(tab.id, surfaceColor);
    return () => setPaneSurface(tab.id, undefined);
  }, [setPaneSurface, tab.id, surfaceColor]);
  const hostKeywordHighlights = hostMetadata?.keywordHighlights;
  const keywordHighlights = useMemo(
    () =>
      resolveKeywordHighlights(
        globalKeywordHighlights,
        hostKeywordHighlights,
        hostKeywordHighlights?.profileId
          ? keywordHighlightProfiles.find(
              (profile) => profile.id === hostKeywordHighlights.profileId,
            )?.rules
          : undefined,
      ),
    [globalKeywordHighlights, hostKeywordHighlights, keywordHighlightProfiles],
  );

  /** Ask the server for a size, once per size. */
  const sendWantedSize = useCallback((cols: number, rows: number) => {
    const socket = wsRef.current;
    if (socket?.readyState !== WebSocket.OPEN) return;
    const last = wantedRef.current;
    if (last?.cols === cols && last.rows === rows) return;
    wantedRef.current = { cols, rows };
    socket.send(JSON.stringify({ op: 'resize', cols, rows }));
  }, []);

  /** The size that fits the pane, where there is something to measure. */
  const fittingSize = useCallback((): { cols: number; rows: number } | undefined => {
    if (!shouldFitTerminal(containerRef.current)) return undefined;
    const fits = fitRef.current?.proposeDimensions();
    return fits && Number.isFinite(fits.cols) && Number.isFinite(fits.rows) ? fits : undefined;
  }, []);

  /** Refit, unless the pane is hidden and there is nothing to measure. */
  const fitTerminal = useCallback((): boolean => {
    if (!shouldFitTerminal(containerRef.current)) return false;
    const pin = pinRef.current;
    if (!pin) {
      fitRef.current?.fit();
      return true;
    }
    // The server decides this terminal's size: it is told what would fit, and says what it gives.
    const fits = fittingSize();
    if (!fits) return true;
    if (fits.cols === pin.cols && fits.rows === pin.rows) pinRef.current = null;
    showPinned(pinRef.current, fits);
    sendWantedSize(fits.cols, fits.rows);
    return true;
  }, [fittingSize, sendWantedSize, showPinned]);

  /** Return to the DOM renderer — the pref-off path and context loss share it. */
  const dropWebglAddon = useCallback(() => {
    const webgl = webglAddonRef.current;
    if (!webgl) return;
    webglAddonRef.current = null;
    webgl.dispose();
    fitTerminal();
  }, [fitTerminal]);

  const applyZoom = (action: 'in' | 'out' | 'reset') => {
    const base = usePrefsStore.getState().monoFontSize;
    const next =
      action === 'reset'
        ? base
        : Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, base + zoomRef.current + (action === 'in' ? 1 : -1)));
    zoomRef.current = next - base;
    const term = termRef.current;
    if (term) {
      term.options.fontSize = next;
      fitTerminal();
    }
  };

  function mount(el: HTMLDivElement, active: boolean) {
    const prefs = usePrefsStore.getState();
    const initialFontSize = Math.min(
      MAX_FONT_SIZE,
      Math.max(MIN_FONT_SIZE, prefs.monoFontSize + zoomRef.current),
    );
    const initialFontStack = terminalFontStack(prefs.fontFamily);
    const term = new Terminal({
      fontSize: initialFontSize,
      fontFamily: initialFontStack,
      lineHeight: prefs.lineHeight,
      cursorBlink: prefs.cursorBlink,
      cursorStyle: prefs.cursorStyle,
      scrollback: prefs.scrollback,
      altClickMovesCursor: altClickMovesCursorForFileLinkActivation(
        prefs.terminalFileLinkActivation,
        IS_MAC,
      ),
      // ED2 pushes the screen into scrollback instead of blanking it, so a
      // shell that clears on login cannot destroy freshly restored history.
      scrollOnEraseInDisplay: true,
      allowProposedApi: true,
      // ImageAddon uses a bottom layer for negative-z Kitty placements.
      allowTransparency: true,
      theme: terminalTheme,
      // ANSI uses the same palette entries for foregrounds and backgrounds,
      // so combinations chosen by remote tools are not always legible in
      // every theme. Let xterm adjust only the rendered foreground as needed.
      minimumContrastRatio: TERMINAL_MINIMUM_CONTRAST_RATIO,
      // Shell-integration failure marks and search matches render here,
      // like VS Code's scrollbar annotations.
      scrollbar: { width: 14 },
      // icat &co discover cell pixel metrics via CSI 14/16 t when the PTY
      // reports no pixel size.
      windowOptions: { getWinSizePixels: true, getCellSizePixels: true, getWinSizeChars: true },
      // xterm 6.1 owns the Kitty keyboard state and key event lifecycle.
      // Installing a second encoder would emit printable keys twice.
      vtExtensions: { kittyKeyboard: true },
    });
    if (IS_MAC) {
      // Option is Meta or a typing key for each keystroke, so one Option key
      // can send Meta while the other keeps typing the layout's characters.
      watchOptionKeys();
      term.attachCustomKeyEventHandler(() => {
        term.options.macOptionIsMeta = heldOptionIsMeta(usePrefsStore.getState().macOptionAsMeta);
        return true;
      });
    }
    const fit = new FitAddon();
    fitRef.current = fit;
    termRef.current = term;
    term.loadAddon(fit);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    // xterm 6.1 streams Kitty APC payloads straight into ImageAddon's WASM
    // base64 decoder. This also handles Sixel and iTerm2 inline images.
    const image = new ImageAddon({
      kittySizeLimit: 64 * 1024 * 1024,
      storageLimit: active ? ACTIVE_IMAGE_STORAGE_MB : BACKGROUND_IMAGE_STORAGE_MB,
    });
    imageRef.current = image;
    term.loadAddon(image);
    const search = new SearchAddon();
    term.loadAddon(search);
    findHighlightsRef.current = attachFindHighlights(term, search);
    const serialize = new SerializeAddon();
    term.loadAddon(serialize);
    const onSearchResults = search.onDidChangeResults(setSearchResult);
    term.open(el);
    // The pane is not always laid out by the time the terminal mounts, and a
    // pane opened behind another tab never is. The observer below catches the
    // first real size; until then the session keeps xterm's own default.
    let fitted = fitTerminal();
    keywordHighlighterRef.current = attachKeywordHighlighter(term, keywordHighlights);
    // Recalculate the cells once the faces are there, and repaint anything that
    // arrived while Chromium was still showing a fallback.
    const fontsMeasured = loadTerminalFonts(initialFontSize, initialFontStack)
      .then(() => {
        if (termRef.current !== term) return;
        remeasureCells(term);
        // The WebGL atlas caches glyphs rasterized with the fallback face;
        // refresh alone would repaint those same bitmaps.
        webglAddonRef.current?.clearTextureAtlas();
        term.refresh(0, term.rows - 1);
        fitTerminal();
      })
      .catch(() => undefined);

    // Ctrl+wheel zoom, the convention every terminal user tries first.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      applyZoom(event.deltaY < 0 ? 'in' : 'out');
    };
    el.addEventListener('wheel', onWheel, { passive: false, capture: true });

    const onResize = term.onResize(({ cols, rows }) => {
      // A size the server gave is not one to ask it for.
      if (pinRef.current) return;
      sendWantedSize(cols, rows);
    });

    // Dragging a side panel — and the open/close transitions of those panels —
    // change our width on every animation frame. Fitting each frame reflows the
    // buffer and SIGWINCHes the remote shell dozens of times per drag, and the
    // shell repaints its prompt at every intermediate width, which leaves
    // redraw debris in the scrollback. Fit once the width holds still instead.
    let fitTimer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      // The first measurable size — the layout landing, or a pane opened
      // behind another tab finally coming to the front — is not a drag, and
      // waiting it out would let the session connect at the wrong width.
      if (!fitted) {
        fitted = fitTerminal();
        if (fitted) return;
      }
      if (fitTimer !== undefined) clearTimeout(fitTimer);
      fitTimer = setTimeout(() => {
        fitTimer = undefined;
        fitTerminal();
      }, RESIZE_SETTLE_MS);
    });
    observer.observe(el);

    return {
      term,
      serialize,
      /** Settles once the size is that of the terminal's own font. */
      measured: Promise.race([
        fontsMeasured,
        new Promise<void>((resolve) => setTimeout(resolve, FONTS_TIMEOUT_MS)),
      ]),
      ensureFitted() {
        if (!fitted) fitted = fitTerminal();
      },
      dispose() {
        if (fitTimer !== undefined) clearTimeout(fitTimer);
        observer.disconnect();
        el.removeEventListener('wheel', onWheel, true);
        onResize.dispose();
        onSearchResults.dispose();
        findHighlightsRef.current?.dispose();
        keywordHighlighterRef.current?.dispose();
        term.dispose();
        findHighlightsRef.current = null;
        imageRef.current = null;
        webglAddonRef.current = null;
        keywordHighlighterRef.current = null;
        termRef.current = null;
        fitRef.current = null;
      },
    };
  }

  const updateStorageLimit = useCallback((active: boolean) => {
    if (imageRef.current) {
      imageRef.current.storageLimit = active ? ACTIVE_IMAGE_STORAGE_MB : BACKGROUND_IMAGE_STORAGE_MB;
    }
  }, []);

  function resetSize() {
    pinRef.current = null;
    wantedRef.current = null;
    setPinned(null);
  }

  function applyServerSize(term: Terminal, cols: number, rows: number) {
    // The size the pane has on the server, which is what its program draws for.
    const fits = fittingSize();
    const same = !!fits && fits.cols === cols && fits.rows === rows;
    // Before the terminal takes the size, so that it is not asked for as this window's own.
    pinRef.current = same ? null : { cols, rows };
    showPinned(pinRef.current, fits);
    if (term.cols !== cols || term.rows !== rows) term.resize(cols, rows);
  }

  return {
    containerRef, termRef, findHighlightsRef, wsRef, rexColorsRef, zoomRef, sshHostsRef,
    webglAddonRef, keywordHighlighterRef,
    pinned, searchResult, setSearchResult, implicitCr, keywordHighlights, terminalTheme,
    currentPastePacing, currentInputModes, mount, fitTerminal, dropWebglAddon, applyZoom,
    resetSize, applyServerSize, updateStorageLimit,
  };
}

/** Run after mounting so every new generation picks up all live preferences. */
export function useLiveTerminalDisplay(display: TerminalDisplay, generation: number) {
  const {
    containerRef, termRef, wsRef, rexColorsRef, zoomRef, webglAddonRef, keywordHighlighterRef, implicitCr,
    keywordHighlights, terminalTheme, fitTerminal, dropWebglAddon,
  } = display;
  const monoFontSize = usePrefsStore((s) => s.monoFontSize);
  const fontFamily = usePrefsStore((s) => s.fontFamily);
  const lineHeight = usePrefsStore((s) => s.lineHeight);
  const cursorBlink = usePrefsStore((s) => s.cursorBlink);
  const cursorStyle = usePrefsStore((s) => s.cursorStyle);
  const scrollback = usePrefsStore((s) => s.scrollback);
  const webglRenderer = usePrefsStore((s) => s.webglRenderer);

  // Implicit CR is xterm's convertEol: live like the keys, and a device can still switch it with LNM.
  useEffect(() => {
    const term = termRef.current;
    if (term) term.options.convertEol = implicitCr;
  }, [implicitCr, generation, termRef]);

  // Preferences apply live to the running terminal — no reopen needed.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    const nextFontSize = Math.min(
      MAX_FONT_SIZE,
      Math.max(MIN_FONT_SIZE, monoFontSize + zoomRef.current),
    );
    const nextFontStack = terminalFontStack(fontFamily);
    term.options.fontSize = nextFontSize;
    term.options.fontFamily = nextFontStack;
    term.options.lineHeight = lineHeight;
    term.options.cursorBlink = cursorBlink;
    term.options.cursorStyle = cursorStyle;
    term.options.scrollback = scrollback;
    term.options.theme = terminalTheme;
    const colorsSocket = wsRef.current;
    if (rexColorsRef.current && colorsSocket?.readyState === WebSocket.OPEN) {
      colorsSocket.send(JSON.stringify({ op: 'colors', ...themeColors(terminalTheme) }));
    }
    fitTerminal();
    void document.fonts
      .load(`${nextFontSize}px ${nextFontStack}`, '[15:58:10] root@rocker1:~')
      .then(() => {
        if (
          termRef.current !== term ||
          term.options.fontFamily !== nextFontStack ||
          term.options.fontSize !== nextFontSize
        ) {
          return;
        }
        remeasureCells(term);
        webglAddonRef.current?.clearTextureAtlas();
        term.refresh(0, term.rows - 1);
        fitTerminal();
      })
      .catch(() => undefined);
  }, [
    monoFontSize, fontFamily, lineHeight, cursorBlink, cursorStyle, scrollback, terminalTheme, generation,
    webglAddonRef, wsRef, fitTerminal, rexColorsRef, zoomRef, termRef,
  ]);

  // The GPU renderer is a live preference: loading the addon hands painting
  // over to WebGL, disposing it drops back to the DOM renderer — no session
  // reopen either way. The import stays lazy so the chunk lands outside the
  // eager bundle, and a context loss (backgrounded tab, GPU driver reset)
  // disposes the addon, which also returns to the DOM renderer.
  //
  // Both renderers size the cell alike: WebGL floors the measured width to
  // whole device pixels (14px JetBrains Mono = 8.4px becomes 8.0), and the
  // xterm patch makes the DOM renderer do the same. A swap therefore keeps the
  // grid, and the session is not resized: no redrawn prompt, no rewrapped
  // lines. The refit after each swap finds nothing to do; it stays so that an
  // xterm update that loses the patch shows up as a resize, not as dead space
  // beside the pane.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    if (!webglRenderer) {
      dropWebglAddon();
      return;
    }
    if (webglAddonRef.current) return;
    let cancelled = false;
    const onFontsLoaded = () => {
      if (termRef.current !== term || !webglAddonRef.current) return;
      webglAddonRef.current.clearTextureAtlas();
      term.refresh(0, term.rows - 1);
    };
    const attach = () => {
      void loadWebglAddon()
        .then(({ WebglAddon }) => {
          if (cancelled || termRef.current !== term || webglAddonRef.current) return;
          const webgl = new WebglAddon();
          webgl.onContextLoss(() => dropWebglAddon());
          try {
            term.loadAddon(webgl);
          } catch (err) {
            webgl.dispose();
            throw err;
          }
          // Only a live addon may reach the ref: a failed activation must not
          // suppress retries or make toggle-off dispose a renderer that never ran.
          webglAddonRef.current = webgl;
          fitTerminal();
          // Faces the preload did not cover (other weights, unicode-range
          // subsets) load on first use, after WebGL has already cached the
          // fallback glyph. The DOM renderer repaints on its own; the atlas
          // has to be dropped.
          document.fonts.addEventListener('loadingdone', onFontsLoaded);
        })
        .catch(() => {
          // Chunk fetch failed or WebGL2 is unusable — the DOM renderer stays.
          if (webglUnavailableWarned) return;
          webglUnavailableWarned = true;
          showToast('warning', 'GPU rendering is unavailable here — terminals keep the standard renderer.');
        });
    };
    // Behind other tabs there is nothing to paint, and a window that restores
    // many tabs would set up a GPU context for each before any of them connects.
    const container = containerRef.current;
    let shown: ResizeObserver | undefined;
    if (!container || shouldFitTerminal(container)) attach();
    else {
      shown = new ResizeObserver(() => {
        if (!shouldFitTerminal(container)) return;
        shown?.disconnect();
        attach();
      });
      shown.observe(container);
    }
    return () => {
      cancelled = true;
      shown?.disconnect();
      document.fonts.removeEventListener('loadingdone', onFontsLoaded);
    };
  }, [webglRenderer, generation, fitTerminal, webglAddonRef, dropWebglAddon, termRef, containerRef]);

  useEffect(() => {
    keywordHighlighterRef.current?.setRules(keywordHighlights);
  }, [keywordHighlights, generation, keywordHighlighterRef]);
}
