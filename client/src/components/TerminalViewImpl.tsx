import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { useTheme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import CodeOutlinedIcon from '@mui/icons-material/CodeOutlined';
import CompareArrowsIcon from '@mui/icons-material/CompareArrows';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import ContentPasteIcon from '@mui/icons-material/ContentPaste';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import SearchIcon from '@mui/icons-material/Search';
import SelectAllIcon from '@mui/icons-material/SelectAll';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { ImageAddon } from '@xterm/addon-image';
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Unicode11Addon } from '@xterm/addon-unicode11';
// Type-only: the addon stays lazily imported at runtime so it lands in its
// own async chunk instead of the eager xterm bundle.
import type { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import type { AppInfo, PastePacing, TerminalServerMessage } from '@muxus/shared';
import {
  isPacedPaste,
  isKeptTarget,
  listedHostFor,
  MAX_PACED_PASTE_LENGTH,
  pastePacingFor,
  terminalPasteData,
  withEnterKey,
  wslWindowsPath,
} from '@muxus/shared';
import {
  apiFetch,
  closeTerminalWebSocket,
  wsProtocols,
  wsUrl,
} from '../api/http.js';
import { useSavedHostProfiles, useSshConfig, WSL_DISTRIBUTIONS_KEY } from '../api/queries.js';
import { diagnoseConnection } from '../api/diagnostics.js';
import {
  clipboardHoldsOnlyImageHint,
  copyToClipboard,
  readClipboardContent,
  refreshClipboardImageHint,
} from '../clipboard.js';
import { openCompare, terminalCompareText } from '../compare-sources.js';
import { loadCompareDialog, loadMonacoTextEditor, loadRemoteEditorWorkspace } from '../lazy-features.js';
import { useChordLabel } from '../keymap/hints.js';
import { IS_LINUX, IS_MAC } from '../platform.js';
import { requestCloseTabs } from '../session-actions.js';
import { openRexLink } from '../rex-open.js';
import type { EditorPosition } from '../editor-tabs.js';
import { keptTerminalCwd, rexTabAttached, rexTabNews, tabServer } from '../rex-sessions.js';
import { showToast } from '../state/toast.js';
import {
  broadcastTerminalInput,
  broadcastTerminalPaste,
  mirroredTabIds,
} from '../state/multi-exec.js';
import {
  markPasteStopNoted,
  pasteStoppedNotice,
  setPasteProgress,
  usePasteProgressStore,
} from '../state/paste-progress.js';
import {
  TERMINAL_BOX_FONT,
  TERMINAL_SYMBOL_FONT,
  sshKeepalivePrefField,
  terminalFontStack,
  terminalSchemeIdForMode,
  useCustomTerminalSchemes,
  usePrefsStore,
} from '../state/prefs.js';
import { useTabsStore, type SessionTab } from '../state/tabs.js';
import { takesProgramTitle, tabTitle } from '../tab-titles.js';
import {
  terminalColorForHost,
  terminalSchemeIdForHost,
  TERMINAL_MINIMUM_CONTRAST_RATIO,
  terminalScheme,
  themeWithColorOverrides,
} from '../terminal/palette.js';
import { attachCommandTracker, attachCwdTracker } from '../terminal/shell-integration.js';
import { attachProgramStatus } from '../terminal/program-status.js';
import { attachProgramTitle, nameFromTitle } from '../terminal/program-title.js';
import { useProgramStatusStore } from '../state/program-status.js';
import { usePaneSurfaceStore } from '../state/pane-surface.js';
import { attachOsc52Clipboard } from '../terminal/osc52-clipboard.js';
import { isGraphicsReply, muteTerminalReplies } from '../terminal/rex-replies.js';
import { themeColors } from '../terminal/terminal-colors.js';
import {
  attachKeywordHighlighter,
  resolveKeywordHighlights,
  type KeywordHighlighter,
} from '../terminal/keyword-highlighting.js';
import { saveTerminalOutput } from '../terminal/save-output.js';
import { registerTerminal } from '../terminal/terminal-registry.js';
import { typedInput } from '../terminal/typed-input.js';
import { formatSshSessionSummary } from '../terminal/ssh-session-summary.js';
import {
  DIAGNOSIS_PROGRESS,
  formatConnectionDiagnostics,
} from '../terminal/connection-diagnostics.js';
import { resolveTerminalFilePath, wslTerminalFilePath } from '../terminal/file-links.js';
import {
  altClickMovesCursorForFileLinkActivation,
  terminalFileLinkActivationForPlatform,
} from '../terminal/file-link-activation.js';
import { linkConnectionOf } from '../terminal/host-links.js';
import { attachTerminalLinks } from '../terminal/links.js';
import { flagPasteCharacters, requiresPasteConfirmation } from '../terminal/paste-safety.js';
import { hostPastePacing } from '../terminal/paste-pacing.js';
import {
  hostTerminalInputModes,
  keyboardInputData,
  localEchoText,
  type TerminalInputModes,
} from '../terminal/input-modes.js';
import { shouldFitTerminal } from '../terminal/terminal-fit.js';
import { pinnedSizeNoted } from '../terminal/pinned-size.js';
import { terminalSelectionText } from '../terminal/selection-text.js';
import { bufferText } from '../terminal/buffer-text.js';
import { normalizeTerminalKeyboardInput } from '../terminal/keyboard-input.js';
import { heldOptionIsMeta, watchOptionKeys } from '../terminal/mac-option-key.js';
import { terminalMiddleClick, type TerminalMiddleClick } from '../terminal/middle-click.js';
import {
  rightClickOwnedByProgram,
  rightClickTakenFromProgram,
  terminalRightClickIntent,
  xtermRightClickSelectsWord,
} from '../terminal/right-click.js';
import {
  isCurrentTerminalImagePasteTarget,
  pasteTerminalClipboard,
  storeLocalTerminalClipboardImage,
  type TerminalClipboardPayload,
  TerminalClipboardPasteQueue,
  type TerminalImageLocation,
  uploadTerminalClipboardImage,
} from '../terminal/clipboard-paste.js';
import {
  AuthPromptDialog,
  type AuthPromptRequest,
  type AuthPromptResult,
} from './AuthPromptDialog.js';
import { HostKeyDialog, type HostKeyRequest } from './HostKeyDialog.js';
import { PasteConfirmDialog } from './PasteConfirmDialog.js';
import { PasteProgressOverlay } from './PasteProgress.js';
import { ChordHint } from './ChordHint.js';
import { SplitMenuItems } from './SplitMenuItems.js';
import { SpecialKeyMenuItem, TerminalMenu } from './TerminalMenu.js';
import { useTerminalFileDrop } from './TerminalFileDrop.js';
import {
  AUTO_RECONNECT_STABLE_MS,
  autoReconnectDelayMs,
  autoReconnectNotice,
  canDiagnoseConnection,
  closesTabOnExit,
  CONNECTION_INTERRUPTION_GRACE_MS,
  connectionFailureReason,
  isDiagnoseKey,
  reattachCommand,
  reconnectPrompt,
  sessionEndHeading,
  rendererReattachDelayMs,
  shouldDelayConnectionLost,
  shouldWaitForTerminalOutput,
  terminalNotice,
  type TerminalExitMessage,
} from '../connection-recovery.js';
import {
  fetchTerminalSnapshot,
  putTerminalSnapshot,
  serializeScrollback,
  snapshotBodyBytes,
  TERMINAL_HISTORY_DIVIDER,
  TERMINAL_SNAPSHOT_INTERVAL_MS,
  TERMINAL_SNAPSHOT_QUIET_MS,
  watchSnapshotChanges,
} from '../terminal/scrollback-snapshots.js';
import { registerUnloadKeepalive } from '../unload-keepalive.js';
import { completeTabTransfer } from '../tab-transfer.js';

const SEARCH_DECORATIONS: ISearchOptions['decorations'] = {
  matchBackground: '#594b24',
  matchOverviewRuler: '#d7b84b',
  activeMatchBackground: '#b77b23',
  activeMatchColorOverviewRuler: '#ffb74d',
};

const MIN_FONT_SIZE = 6;
const MAX_FONT_SIZE = 40;
/** Type-ahead held for a session that has not finished connecting. */
const PENDING_INPUT_LIMIT = 64 * 1024;
const ACTIVE_IMAGE_STORAGE_MB = 64;
const BACKGROUND_IMAGE_STORAGE_MB = 16;
/** Quiet period a container size has to hold before the terminal refits. */
const RESIZE_SETTLE_MS = 90;
const TRANSFER_PREPARE_TIMEOUT_MS = 5_000;

/**
 * The last non-blank lines at or above the cursor — usually the prompt and
 * the output just before it. The scan stops one screen up, so a freshly
 * cleared terminal reads as empty instead of walking the whole scrollback.
 */
function recentLines(term: Terminal, count: number): string[] {
  const buffer = term.buffer.active;
  const cursorLine = buffer.baseY + buffer.cursorY;
  const lines: string[] = [];
  for (let y = cursorLine; y >= 0 && y > cursorLine - term.rows && lines.length < count; y--) {
    const text = buffer.getLine(y)?.translateToString(true) ?? '';
    if (text.trim()) lines.unshift(text);
  }
  return lines;
}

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

async function openLinkedTerminalFile(tabId: string, candidate: string, position?: EditorPosition): Promise<void> {
  const tab = useTabsStore.getState().tabs.find((entry) => entry.id === tabId);
  const profile = tab?.profile;
  if (!tab || !profile || (profile.kind !== 'local' && profile.kind !== 'ssh')) return;

  const local = profile.kind === 'local';
  if (!local && tab.sftpAvailable === false) {
    showToast('warning', 'SFTP is disabled for this host, so remote files cannot be edited.');
    return;
  }
  if (!local && !tab.connId) {
    showToast('warning', 'Reconnect the SSH session before opening a remote file.');
    return;
  }

  // A program in WSL prints the distribution's paths; the files are opened by the Windows ones.
  const wsl = local ? tab.wsl : undefined;
  const source = local ? 'local' : 'posix';
  // tmux tells of a pane's folder up to a second after the shell moved, and a
  // name printed since then belongs to the new one: its server is asked below.
  const known = tabServer(tab) === 'tmux' ? undefined : tab.terminalCwd;
  let path = wsl
    ? wslTerminalFilePath(candidate, known, wsl)
    : resolveTerminalFilePath(candidate, known, undefined, source);
  if (!path) {
    const where = local ? 'local' : 'remote';
    const home = candidate.startsWith('~/');
    try {
      if (home) {
        const directory = local
          ? (await apiFetch<AppInfo>('/api/app/info')).homeDir
          : (await apiFetch<{ path: string }>(`/api/sftp/${tab.connId}/home`)).path;
        path = resolveTerminalFilePath(candidate, tab.terminalCwd, directory, source);
      } else if (isKeptTarget(profile.environment)) {
        // What the tab was last told serves where the server has no answer.
        const cwd = await keptTerminalCwd(tab);
        path = wsl
          ? wslTerminalFilePath(candidate, cwd ? wslWindowsPath(cwd, wsl.distribution) : tab.terminalCwd, wsl)
          : resolveTerminalFilePath(candidate, cwd ?? tab.terminalCwd, undefined, source);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      showToast('warning', `Could not resolve the ${where} ${home ? 'home' : 'working'} directory. ${reason}`);
      return;
    }
    const current = useTabsStore.getState().tabs.find((entry) => entry.id === tabId);
    if (
      current?.profile?.kind !== profile.kind ||
      current.connId !== tab.connId ||
      current.terminalId !== tab.terminalId
    ) return;
    if (!path) {
      showToast('warning', `The ${where} working directory is unavailable. Click an absolute path instead.`);
      return;
    }
  }

  // Start both lazy chunks together; the editor still stays out of the
  // terminal bundle and is loaded only after an explicit file-open gesture.
  void Promise.all([loadRemoteEditorWorkspace(), loadMonacoTextEditor()]).catch(() => undefined);
  useTabsStore.getState().openEditor(tabId, path, false, position);
}

interface PendingPaste {
  text: string;
  broadcast: boolean;
  /** This terminal's pacing; the preview can change the line delay. */
  pacing: PastePacing;
  /** Other terminals the paste is mirrored into. */
  mirrored: number;
  resolve: () => void;
}

interface SessionPasteOptions {
  /** The preview's line delay, in place of the host's. */
  lineDelayMs?: number;
  /** The paste was made in this terminal rather than mirrored into it. */
  source?: boolean;
}

/** One warning per page load: the failure is machine-wide, not per-terminal. */
let webglUnavailableWarned = false;

export default function TerminalViewImpl({ tab, active }: { tab: SessionTab; active: boolean }) {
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
  const searchRef = useRef<SearchAddon | null>(null);
  const terminalInputReadyRef = useRef(false);
  const imageRef = useRef<ImageAddon | null>(null);
  const webglAddonRef = useRef<WebglAddon | null>(null);
  const keywordHighlighterRef = useRef<KeywordHighlighter | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  /** xterm's native default is enabled on macOS and disabled elsewhere. */
  const rightClickSelectsWordDefaultRef = useRef(false);
  /** The right click being handled was kept from the program to paste a picture. */
  const rightClickTakenRef = useRef(false);
  /** True from a middle button's release until the paste Linux makes of it has arrived. */
  const selectionPasteRef = useRef(false);
  const lastSearchRequestRef = useRef(tab.searchRequest);
  /** Per-tab zoom offset added to the preference font size. */
  const zoomRef = useRef(0);
  /** Automatic redials since the last stable connection; survives remounts of the socket. */
  const autoReconnectAttemptsRef = useRef(0);
  /** Serialized buffer carried across socket generations by a reconnect. */
  const carryBufferRef = useRef<string | null>(null);
  /** Stored history is fetched at most once per mounted tab. */
  const snapshotFetchedRef = useRef(false);
  const suppressNextInputBroadcastRef = useRef(false);
  const clipboardPasteQueueRef = useRef<TerminalClipboardPasteQueue | null>(null);
  const clipboardPasteQueue = (clipboardPasteQueueRef.current ??= new TerminalClipboardPasteQueue());
  const pendingPasteResolverRef = useRef<(() => void) | null>(null);
  /** Pastes into the live session; set while the terminal is mounted. */
  const sessionPasteRef = useRef<((text: string, options?: SessionPasteOptions) => boolean) | null>(
    null,
  );
  /** A log file was asked for here, so its start is worth confirming. */
  const announceLogFileRef = useRef(false);
  const theme = useTheme();
  const [authPrompt, setAuthPrompt] = useState<AuthPromptRequest | null>(null);
  const [hostKey, setHostKey] = useState<HostKeyRequest | null>(null);
  const [pendingPaste, setPendingPaste] = useState<PendingPaste | null>(null);
  /** The size the server gives the terminal, and whether it differs enough from the pane's to say so. */
  const [pinned, setPinned] = useState<{ cols: number; rows: number; noted: boolean } | null>(null);
  const showPinned = (pin: { cols: number; rows: number } | null, fits: { cols: number; rows: number } | undefined) => {
    const next = pin ? { ...pin, noted: pinnedSizeNoted(pin, fits) } : null;
    setPinned((current) =>
      current?.cols === next?.cols && current?.rows === next?.rows && current?.noted === next?.noted ? current : next,
    );
  };
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCase, setSearchCase] = useState(false);
  const [searchWord, setSearchWord] = useState(false);
  const [searchRegex, setSearchRegex] = useState(false);
  const [searchResult, setSearchResult] = useState({ resultIndex: -1, resultCount: 0 });
  const [ctxMenu, setCtxMenu] = useState<{
    top: number;
    left: number;
    selection: string;
  } | null>(null);
  useEffect(
    () => () => {
      clipboardPasteQueueRef.current?.cancelAll();
      pendingPasteResolverRef.current?.();
      pendingPasteResolverRef.current = null;
    },
    [],
  );
  const [generation, setGeneration] = useState(tab.connectOnMount ? 1 : 0);
  const reconnectRequest = useTabsStore(
    (s) => s.tabs.find((candidate) => candidate.id === tab.id)?.reconnectRequest ?? 0,
  );
  const lastReconnectRequestRef = useRef(reconnectRequest);
  const updateTab = useTabsStore((s) => s.update);
  const queryClient = useQueryClient();
  const notifyOutput = useTabsStore((s) => s.notifyOutput);
  const searchRequest = useTabsStore(
    (s) => s.tabs.find((candidate) => candidate.id === tab.id)?.searchRequest ?? 0,
  );
  const loginSequence = useTabsStore(
    (s) => s.tabs.find((candidate) => candidate.id === tab.id)?.loginSequence,
  );
  const pasting = usePasteProgressStore((s) => tab.id in s.byTab);
  // The menu names the keys as they are bound now, like every other menu.
  const copyChord = useChordLabel('terminal.copy');
  const pasteChord = useChordLabel('terminal.paste');
  const clearChord = useChordLabel('terminal.clear');
  const monoFontSize = usePrefsStore((s) => s.monoFontSize);
  const fontFamily = usePrefsStore((s) => s.fontFamily);
  const lineHeight = usePrefsStore((s) => s.lineHeight);
  const cursorBlink = usePrefsStore((s) => s.cursorBlink);
  const cursorStyle = usePrefsStore((s) => s.cursorStyle);
  const scrollback = usePrefsStore((s) => s.scrollback);
  const webglRenderer = usePrefsStore((s) => s.webglRenderer);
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

  const searchOptions = useMemo<ISearchOptions>(
    () => ({
      caseSensitive: searchCase,
      wholeWord: searchWord,
      regex: searchRegex,
      decorations: SEARCH_DECORATIONS,
    }),
    [searchCase, searchWord, searchRegex],
  );

  // Mirrored terminals each paste at their own host's pace, not this one's.
  const pasteToTerminal = (text: string, broadcast: boolean, lineDelayMs?: number) => {
    const paste = sessionPasteRef.current;
    if (paste?.(text, { lineDelayMs, source: true }) && broadcast) {
      broadcastTerminalPaste(tab.id, text);
    }
  };

  const pasteText = (text: string, broadcast = true): Promise<void> => {
    const { pasteWarnMultiline, pasteWarnLookalikes } = usePrefsStore.getState();
    if (
      (pasteWarnMultiline && requiresPasteConfirmation(text)) ||
      (pasteWarnLookalikes && flagPasteCharacters(text).length > 0)
    ) {
      setSearchOpen(false);
      const { promise, resolve } = Promise.withResolvers<void>();
      pendingPasteResolverRef.current = resolve;
      setPendingPaste({
        text,
        broadcast,
        pacing: pastePacingFor(
          currentPastePacing(),
          termRef.current?.modes.bracketedPasteMode ?? false,
        ),
        mirrored: broadcast ? Math.max(0, mirroredTabIds(tab.id).length - 1) : 0,
        resolve,
      });
      return promise;
    }
    pasteToTerminal(text, broadcast);
    return Promise.resolve();
  };

  // Dropped paths are typed into this terminal only, never broadcast.
  const fileDrop = useTerminalFileDrop(
    tab,
    (text) => pasteToTerminal(text, false),
    () => termRef.current?.focus(),
  );

  /** Ask the server for a size, once per size. */
  const sendWantedSize = (cols: number, rows: number) => {
    const socket = wsRef.current;
    if (socket?.readyState !== WebSocket.OPEN) return;
    const last = wantedRef.current;
    if (last?.cols === cols && last.rows === rows) return;
    wantedRef.current = { cols, rows };
    socket.send(JSON.stringify({ op: 'resize', cols, rows }));
  };

  /** The size that fits the pane, where there is something to measure. */
  const fittingSize = (): { cols: number; rows: number } | undefined => {
    if (!shouldFitTerminal(containerRef.current)) return undefined;
    const fits = fitRef.current?.proposeDimensions();
    return fits && Number.isFinite(fits.cols) && Number.isFinite(fits.rows) ? fits : undefined;
  };

  /** Refit, unless the pane is hidden and there is nothing to measure. */
  const fitTerminal = (): boolean => {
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
  };

  /** Return to the DOM renderer — the pref-off path and context loss share it. */
  const dropWebglAddon = () => {
    const webgl = webglAddonRef.current;
    if (!webgl) return;
    webglAddonRef.current = null;
    webgl.dispose();
    fitTerminal();
  };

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

  const pasteFromClipboard = (
    capture: (signal: AbortSignal) => Promise<TerminalClipboardPayload> = () =>
      readClipboardContent(),
  ) => {
    const operation = clipboardPasteQueue.enqueue(capture, (clipboard, signal) => {
      let stored: TerminalImageLocation | undefined;
      return pasteTerminalClipboard(clipboard, {
        uploadImage: async (png) => {
          const current = useTabsStore
            .getState()
            .tabs.find((candidate) => candidate.id === tab.id);
          if (current?.profile?.kind === 'local') {
            stored = { kind: 'local' };
            return storeLocalTerminalClipboardImage(png, signal);
          }
          if (current?.profile?.kind !== 'ssh') {
            throw new Error('Image paste is available in SSH and local terminals.');
          }
          if (current.sftpAvailable === false) {
            throw new Error('Image paste requires SFTP, which is disabled for this host.');
          }
          if (!current.connId) {
            throw new Error('Reconnect the SSH session before pasting an image.');
          }
          stored = { kind: 'ssh', connectionId: current.connId };
          return uploadTerminalClipboardImage(current.connId, png, signal);
        },
        pasteText,
        pasteImagePath: async (path) => {
          signal.throwIfAborted();
          const current = useTabsStore
            .getState()
            .tabs.find((candidate) => candidate.id === tab.id);
          if (
            !isCurrentTerminalImagePasteTarget({
              stored,
              kind: current?.profile?.kind,
              connectionId: current?.connId,
              inputReady: terminalInputReadyRef.current,
              socketOpen: wsRef.current?.readyState === WebSocket.OPEN,
            })
          ) {
            throw new Error('The session disconnected before the image path was pasted.');
          }
          await pasteText(path, false);
        },
      });
    });
    void operation
      .then((result) => {
        if (result.status === 'skipped' && result.reason === 'unavailable') {
          showToast(
            'warning',
            'Clipboard read unavailable or denied — allow clipboard access, or paste with the keyboard.',
          );
        }
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === 'AbortError') return;
        const detail = error instanceof Error ? error.message : String(error);
        showToast('error', `Could not paste clipboard content. ${detail}`);
      });
  };

  // Right-click behavior is a preference: the terminal-emulator convention
  // (copy the selection when there is one, otherwise paste), always paste,
  // or a context menu. Paste goes through term.paste() so bracketed-paste
  // mode reaches the remote shell intact. A program that reads the mouse owns
  // the right and the middle button alike.
  const programOwnsClick = (term: Terminal, e: React.MouseEvent) =>
    rightClickOwnedByProgram({
      mouseTrackingMode: term.modes.mouseTrackingMode,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      isMac: IS_MAC,
      macOptionClickForcesSelection: term.options.macOptionClickForcesSelection ?? false,
    });

  const prepareRightClick = (e: React.MouseEvent) => {
    const term = termRef.current;
    if (!term) return;
    term.options.rightClickSelectsWord = xtermRightClickSelectsWord(
      rightClickSelectsWordDefaultRef.current,
      usePrefsStore.getState().rightClickAction,
      term.hasSelection(),
      programOwnsClick(term, e),
    );
  };

  // Decided as the button goes down: xterm reports the press to the program
  // from its own mousedown listener, which this capture handler comes before.
  const takeRightClickForImage = (e: React.MouseEvent) => {
    rightClickTakenRef.current = false;
    const term = termRef.current;
    if (!term) return;
    const taken = rightClickTakenFromProgram({
      programOwnsClick: programOwnsClick(term, e),
      intent: terminalRightClickIntent(
        usePrefsStore.getState().rightClickAction,
        terminalSelectionText(term),
      ),
      clipboardHoldsOnlyImage: clipboardHoldsOnlyImageHint(),
    });
    if (!taken) return;
    rightClickTakenRef.current = true;
    e.stopPropagation();
    // xterm would have focused the terminal on the press.
    term.focus();
  };

  /** Keep the clipboard check fresh where a program reads the mouse. */
  const noteClipboardBeforeRightClick = () => {
    const term = termRef.current;
    if (!term || term.modes.mouseTrackingMode === 'none') return;
    if (usePrefsStore.getState().rightClickAction === 'menu') return;
    refreshClipboardImageHint();
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const term = termRef.current;
    if (!term) return;
    const taken = rightClickTakenRef.current;
    rightClickTakenRef.current = false;
    if (!taken && programOwnsClick(term, e)) return;
    const intent = terminalRightClickIntent(
      usePrefsStore.getState().rightClickAction,
      terminalSelectionText(term),
    );
    if (intent.kind === 'menu') {
      setCtxMenu({ top: e.clientY, left: e.clientX, selection: intent.selection });
      return;
    }
    if (intent.kind === 'copy') {
      void copyToClipboard(intent.selection).then((ok) => {
        if (ok) term.clearSelection();
      });
      return;
    }
    pasteFromClipboard();
  };

  // A middle click pastes unless the preference turns it off. Linux pastes the
  // text that was last selected by itself, and that arrives as a paste event
  // like any other, so only macOS and Windows are pasted for here.
  const middleClick = (e: React.MouseEvent): TerminalMiddleClick | undefined => {
    const term = termRef.current;
    if (e.button !== 1 || !term) return undefined;
    return terminalMiddleClick({
      action: usePrefsStore.getState().middleClickAction,
      programOwnsClick: programOwnsClick(term, e),
      pastesSelectionItself: IS_LINUX,
    });
  };

  useEffect(() => {
    if (reconnectRequest === lastReconnectRequestRef.current) return;
    lastReconnectRequestRef.current = reconnectRequest;
    setGeneration((current) => current + 1);
  }, [reconnectRequest]);

  // A renamed tab renames the session history record it is logging to.
  const titleRef = useRef(tab.title);
  useEffect(() => {
    if (titleRef.current === tab.title) return;
    titleRef.current = tab.title;
    const socket = wsRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ op: 'set-title', title: tab.title }));
    }
  }, [tab.title]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    terminalInputReadyRef.current = false;
    const shouldConnect = generation > 0;
    const unattended = tab.reconnectRequest === 0 ? tab.restored === true : tab.reconnectUnattended === true;
    // A tmux/screen reattach brings back its own directory instead.
    const reconnectCwd =
      tab.profile.kind === 'ssh' && tab.reconnectRequest > 0 && !tab.reconnectMode
        ? tab.terminalCwd
        : undefined;
    if (shouldConnect) {
      updateTab(tab.id, {
        status: 'connecting',
        connId: undefined,
        sftpAvailable: undefined,
        systemOpenSsh: undefined,
        terminalCwd: undefined,
        wsl: undefined,
      });
    }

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
    rightClickSelectsWordDefaultRef.current = term.options.rightClickSelectsWord ?? false;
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
    searchRef.current = search;
    term.loadAddon(search);
    const serialize = new SerializeAddon();
    term.loadAddon(serialize);
    const onSearchResults = search.onDidChangeResults(setSearchResult);
    term.open(el);
    // The pane is not always laid out by the time the terminal mounts, and a
    // pane opened behind another tab never is. The observer below catches the
    // first real size; until then the session keeps xterm's own default.
    let fitted = fitTerminal();
    keywordHighlighterRef.current = attachKeywordHighlighter(term, keywordHighlights);
    // Webfonts load lazily. Wait for the selected text face and the bundled
    // box-drawing and symbol faces, then recalculate cells and repaint anything
    // that arrived while Chromium was still showing a fallback.
    void Promise.all([
      document.fonts.load(
        `${initialFontSize}px ${initialFontStack}`,
        '[15:58:10] root@rocker1:~',
      ),
      // Bold resolves to a separate face (JetBrains Mono 500, synthesized up).
      document.fonts.load(
        `bold ${initialFontSize}px ${initialFontStack}`,
        '[15:58:10] root@rocker1:~',
      ),
      document.fonts.load(`${initialFontSize}px ${TERMINAL_BOX_FONT}`, '\u2500\u2588'),
      document.fonts.load(
        `${initialFontSize}px ${TERMINAL_SYMBOL_FONT}`,
        '\ue0b0\uf015\uf31b\u276f',
      ),
    ])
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

    const encoder = new TextEncoder();
    let ready = false;
    // A paced paste went out and the backend has not reported it finished.
    let pacedPastePending = false;
    // The server ignores input until the session exists, so keystrokes typed
    // into a pane that is still connecting wait here and go out the moment it
    // is ready — the type-ahead every real terminal gives you, which matters
    // most right after a split.
    // Paced pastes wait here as their JSON frames, in order with the keystrokes.
    let pendingInput: Array<string | Uint8Array<ArrayBuffer>> = [];
    let pendingInputBytes = 0;
    const flushPendingInput = () => {
      const socket = wsRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      for (const chunk of pendingInput) socket.send(chunk);
      pendingInput = [];
      pendingInputBytes = 0;
    };
    const sendFrame = (frame: string | Uint8Array<ArrayBuffer>): boolean => {
      const socket = wsRef.current;
      if (!socket || socket.readyState > WebSocket.OPEN) return false;
      if (ready && socket.readyState === WebSocket.OPEN) {
        socket.send(frame);
        return true;
      }
      if (pendingInputBytes + frame.length <= PENDING_INPUT_LIMIT) {
        pendingInput.push(frame);
        pendingInputBytes += frame.length;
      }
      return true;
    };
    const sendInput = (data: string | Uint8Array<ArrayBuffer>): boolean =>
      sendFrame(typeof data === 'string' ? encoder.encode(data) : data);

    // Shows what was sent when the host does not echo it; nothing extra is sent.
    const echoInput = (text: string) => {
      if (!currentInputModes().localEcho) return;
      const shown = localEchoText(text);
      if (shown) term.write(shown);
    };

    // Keystrokes typed here or mirrored from another terminal, with this host's keys.
    const sendKeyboardInput = (data: string | Uint8Array<ArrayBuffer>): boolean => {
      if (typeof data !== 'string') return sendInput(data);
      if (!sendInput(keyboardInputData(data, currentInputModes()))) return false;
      echoInput(data);
      return true;
    };

    // A paste typed in at the host's pace is paced by the backend, whose
    // timers keep running while this window is hidden. Bracketed paste mode
    // is this terminal's own, so the markers fit the program reading it.
    const pasteIntoSession = (
      text: string,
      { lineDelayMs, source = false }: SessionPasteOptions = {},
    ): boolean => {
      if (!text) return true;
      const pacing = pastePacingFor(currentPastePacing(), term.modes.bracketedPasteMode);
      if (lineDelayMs !== undefined) pacing.lineDelayMs = lineDelayMs;
      const bracketed = term.modes.bracketedPasteMode;
      const { enterKey } = currentInputModes();
      if (!isPacedPaste(pacing)) {
        if (!source) {
          if (!sendInput(terminalPasteData(text, bracketed, enterKey))) return false;
          echoInput(text);
          return true;
        }
        // xterm's own paste, as without pacing; an ended session takes it as
        // the key that reconnects.
        const socket = wsRef.current;
        const live = !!socket && socket.readyState <= WebSocket.OPEN;
        suppressNextInputBroadcastRef.current = true;
        term.paste(text);
        if (live) echoInput(text);
        return live;
      }
      if (text.length > MAX_PACED_PASTE_LENGTH) {
        if (source) showToast('error', 'This paste is too long to send with a delay. Paste it in parts.');
        return false;
      }
      const message = {
        op: 'paste',
        text,
        bracketed,
        ...pacing,
        ...(enterKey === 'cr' ? {} : { enterKey }),
      };
      if (!sendFrame(JSON.stringify(message))) {
        if (source) reconnectFromTerminalInput();
        return false;
      }
      pacedPastePending = true;
      echoInput(text);
      if (source) term.scrollToBottom();
      return true;
    };
    sessionPasteRef.current = pasteIntoSession;

    // Saved commands are typed, never bracketed, at the host's paste pace.
    const typeIntoSession = (text: string): boolean => {
      const behindPaste = pacedPastePending || tab.id in usePasteProgressStore.getState().byTab;
      const input = typedInput(text, currentPastePacing(), behindPaste, currentInputModes().enterKey);
      if (input.kind === 'direct') {
        if (!input.data) return true;
        if (!sendInput(input.data)) return false;
      } else {
        if (!sendFrame(JSON.stringify(input.message))) return false;
        if (isPacedPaste(input.message)) pacedPastePending = true;
      }
      echoInput(text);
      return true;
    };

    attachOsc52Clipboard(
      term,
      (text) => {
        void copyToClipboard(text);
      },
      () => usePrefsStore.getState().allowOsc52ClipboardWrite,
      (data) => {
        sendInput(data);
      },
    );

    let transferPreparation: {
      resolve: (prepared: boolean) => void;
      timer: ReturnType<typeof setTimeout>;
    } | undefined;
    const settleTransferPreparation = (prepared: boolean) => {
      const pending = transferPreparation;
      if (!pending) return;
      transferPreparation = undefined;
      clearTimeout(pending.timer);
      pending.resolve(prepared);
    };

    const unregister = registerTerminal(tab.id, {
      focus: () => term.focus(),
      cursorAnchorPosition: () => {
        const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
        if (!screen || term.cols <= 0 || term.rows <= 0) return undefined;
        const bounds = screen.getBoundingClientRect();
        const cursor = term.buffer.active;
        const column = Math.min(Math.max(cursor.cursorX, 0), term.cols - 1);
        const row = Math.min(Math.max(cursor.cursorY, 0), term.rows - 1);
        return {
          left: Math.round(bounds.left + ((column + 0.5) * bounds.width) / term.cols),
          top: Math.round(bounds.top + ((row + 1) * bounds.height) / term.rows),
        };
      },
      sendInput,
      sendKeyboardInput,
      typeText: typeIntoSession,
      clear: () => term.clear(),
      selectAll: () => term.selectAll(),
      hasSelection: () => term.hasSelection(),
      getSelection: () => terminalSelectionText(term),
      bufferText: () => bufferText(term.buffer.active),
      recentLines: (count) => recentLines(term, count),
      bufferHtml: () => serialize.serializeAsHTML({ includeGlobalBackground: true }),
      persistSnapshot: async () => {
        if (!usePrefsStore.getState().restoreScrollback) return;
        const data = serializeScrollback(serialize);
        if (data !== undefined) await putTerminalSnapshot(tab.id, data);
      },
      prepareTransfer: () => {
        const socket = wsRef.current;
        if (
          transferPreparation ||
          !socket ||
          socket.readyState !== WebSocket.OPEN
        ) {
          return Promise.resolve(false);
        }
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            if (transferPreparation?.resolve !== resolve) return;
            transferPreparation = undefined;
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ op: 'cancel-transfer' }));
            }
            resolve(false);
          }, TRANSFER_PREPARE_TIMEOUT_MS);
          transferPreparation = { resolve, timer };
          socket.send(JSON.stringify({ op: 'prepare-transfer' }));
        });
      },
      cancelTransfer: () => {
        settleTransferPreparation(false);
        const socket = wsRef.current;
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ op: 'cancel-transfer' }));
        }
      },
      zoomIn: () => applyZoom('in'),
      zoomOut: () => applyZoom('out'),
      zoomReset: () => applyZoom('reset'),
      zoomPercent: () => {
        const base = usePrefsStore.getState().monoFontSize;
        return Math.round(((base + zoomRef.current) / base) * 100);
      },
      paste: (text) =>
        pasteFromClipboard(() => Promise.resolve({ kind: 'text', text })),
      pasteClipboard: pasteFromClipboard,
      sendPaste: (text) => pasteIntoSession(text),
      cancelPaste: () => {
        const socket = wsRef.current;
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ op: 'paste-cancel' }));
        }
      },
      setLogging: (patch) => {
        const socket = wsRef.current;
        if (!socket || socket.readyState !== WebSocket.OPEN) return false;
        if (patch.logToFile) announceLogFileRef.current = true;
        socket.send(JSON.stringify({ op: 'set-logging', ...patch }));
        return true;
      },
      sendBreak: () => {
        const socket = wsRef.current;
        if (!ready || !socket || socket.readyState !== WebSocket.OPEN) return false;
        socket.send(JSON.stringify({ op: 'send-break' }));
        return true;
      },
      cancelLoginSequence,
    });

    const onNativePaste = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const text = event.clipboardData?.getData('text/plain');
      if (text) {
        pasteFromClipboard(() => Promise.resolve({ kind: 'text', text }));
      } else if (!selectionPasteRef.current) {
        // A paste without text may be a copied picture, which is read from the
        // clipboard. A middle click with nothing selected is no such paste.
        pasteFromClipboard();
      }
    };
    el.addEventListener('paste', onNativePaste, true);

    // Ctrl+wheel zoom, the convention every terminal user tries first.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      applyZoom(event.deltaY < 0 ? 'in' : 'out');
    };
    el.addEventListener('wheel', onWheel, { passive: false, capture: true });

    const commandTracker = attachCommandTracker(term);
    const programStatus = attachProgramStatus(term, {
      enabled: () => usePrefsStore.getState().showProgramStatus,
      reply: (data) => {
        sendInput(data);
      },
      update: (change) => useProgramStatusStore.getState().update(tab.id, change),
    });
    const showProgramTitle = (programTitle: string | undefined) => {
      const current = useTabsStore.getState().tabs.find((candidate) => candidate.id === tab.id);
      if (current && current.programTitle !== programTitle) updateTab(tab.id, { programTitle });
    };
    const programTitles = attachProgramTitle(term, (title) => {
      const current = useTabsStore.getState().tabs.find((candidate) => candidate.id === tab.id);
      const kind = current?.profile?.kind;
      if (!current || (kind !== 'ssh' && kind !== 'telnet')) return;
      if (!takesProgramTitle(current, sshHostsRef.current)) return;
      const name = nameFromTitle(kind, title);
      if (name !== undefined) showProgramTitle(name || undefined);
    });
    // The folder the terminal is in, as its shell reports it or its server tells it.
    const followCwd = (reported: string) => {
      const current = useTabsStore.getState().tabs.find((candidate) => candidate.id === tab.id);
      // This computer's files are known by their Windows paths, those in WSL too.
      const terminalCwd =
        current?.wsl && reported.startsWith('/')
          ? wslWindowsPath(reported, current.wsl.distribution)
          : reported;
      if (current?.terminalCwd !== terminalCwd) updateTab(tab.id, { terminalCwd });
    };
    const cwdTracker =
      tab.profile.kind === 'ssh' || tab.profile.kind === 'local' ? attachCwdTracker(term, followCwd) : undefined;
    // A Rex server answers what programs ask of the terminal, and so does tmux.
    // Registered after every other handler, so the questions reach neither
    // xterm nor them.
    const mutedReplies =
      (tab.profile.kind === 'ssh' || tab.profile.kind === 'local') && isKeptTarget(tab.profile.environment)
        ? muteTerminalReplies(term.parser)
        : undefined;
    // The connection and click preference can both change while a tab is open.
    const currentTab = () => useTabsStore.getState().tabs.find((entry) => entry.id === tab.id);
    const links = attachTerminalLinks(term, {
      activation: () => terminalFileLinkActivationForPlatform(usePrefsStore.getState().terminalFileLinkActivation, IS_MAC),
      hostConnection: () => linkConnectionOf(currentTab()),
      filesEnabled: () => {
        const current = currentTab();
        return current?.profile?.kind === 'local' ||
          (current?.profile?.kind === 'ssh' && current.sftpAvailable === true);
      },
      openFile: (candidate, position) => openLinkedTerminalFile(tab.id, candidate, position),
    });

    // Application chords never reach xterm: the shortcut layer consumes them
    // in the capture phase, and anything it declines is encoded for the shell
    // (kitty keyboard protocol included) exactly as if Muxus had no bindings.
    const onSelection = term.onSelectionChange(() => {
      if (usePrefsStore.getState().copyOnSelect && term.hasSelection()) {
        void copyToClipboard(terminalSelectionText(term));
      }
    });
    const onNativeCopy = (event: ClipboardEvent) => {
      if (!term.hasSelection() || !event.clipboardData) return;
      const nativeSelection = term.getSelection();
      const selection = terminalSelectionText(term);
      if (selection === nativeSelection) return;
      event.clipboardData.setData('text/plain', selection);
      event.preventDefault();
      event.stopPropagation();
    };
    el.addEventListener('copy', onNativeCopy, { capture: true });

    let ws: WebSocket | undefined;
    let disposed = false;
    let exitMessage: TerminalExitMessage | undefined;
    let interruptionTimer: ReturnType<typeof setTimeout> | undefined;
    let rendererReattachTimer: ReturnType<typeof setTimeout> | undefined;
    let rendererStableTimer: ReturnType<typeof setTimeout> | undefined;
    let autoReconnectTimer: ReturnType<typeof setTimeout> | undefined;
    /** The ended session offers the diagnose key. */
    let diagnosable = false;
    let diagnosis: AbortController | undefined;
    let rendererReattachAttempts = 0;
    let terminalId = tab.transferId ? tab.terminalId : undefined;
    let pendingTransferId = tab.transferId;
    let sawAuthPrompt = false;
    let readyAt = 0;
    let snapshotDirty = false;
    let snapshotRevision = 0;
    let snapshotSaving = false;
    let unloadQueuedRevision: number | undefined;
    let receivedTerminalOutput = false;
    let waitingForTerminalOutput = false;
    let transportSuspect = false;
    let transientStatusVisible = false;
    const clearTransientStatus = () => {
      if (!transientStatusVisible) return;
      transientStatusVisible = false;
      term.write('\r\x1b[2K');
    };

    // Persist recent output in the background so a later restore can replay it.
    // Keep the buffer dirty until the request succeeds: an unload that races
    // an ordinary fetch must still queue a keepalive copy.
    const persistSnapshot = () => {
      if (
        !snapshotDirty ||
        snapshotSaving ||
        !usePrefsStore.getState().restoreScrollback
      ) {
        return;
      }
      const data = serializeScrollback(serialize);
      if (data === undefined) return;
      const savedRevision = snapshotRevision;
      snapshotSaving = true;
      void putTerminalSnapshot(tab.id, data).then((saved) => {
        snapshotSaving = false;
        if (saved && snapshotRevision === savedRevision) snapshotDirty = false;
      });
    };
    const snapshotTimer = setInterval(() => persistSnapshot(), TERMINAL_SNAPSHOT_INTERVAL_MS);
    // The interval alone would lose a command run seconds before the window
    // closes, so snapshot once output goes quiet as well.
    let quietSnapshotTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleQuietSnapshot = () => {
      if (quietSnapshotTimer !== undefined) clearTimeout(quietSnapshotTimer);
      quietSnapshotTimer = setTimeout(() => {
        quietSnapshotTimer = undefined;
        persistSnapshot();
      }, TERMINAL_SNAPSHOT_QUIET_MS);
    };
    const snapshotChanges = watchSnapshotChanges(term, () => {
      snapshotDirty = true;
      snapshotRevision += 1;
      scheduleQuietSnapshot();
    });
    const unregisterUnloadFlush = registerUnloadKeepalive(
      (maxBodyBytes) => {
        if (!snapshotDirty || !usePrefsStore.getState().restoreScrollback) return 0;
        if (unloadQueuedRevision === snapshotRevision) return 0;
        const data = serializeScrollback(serialize, { maxBodyBytes });
        if (data === undefined) return 0;
        const savedRevision = snapshotRevision;
        unloadQueuedRevision = savedRevision;
        void putTerminalSnapshot(tab.id, data, { keepalive: true }).then((saved) => {
          if (saved && snapshotRevision === savedRevision) snapshotDirty = false;
          if (unloadQueuedRevision === savedRevision) unloadQueuedRevision = undefined;
        });
        return snapshotBodyBytes(data);
      },
      {
        priority: 0,
        isPending: () =>
          snapshotDirty &&
          usePrefsStore.getState().restoreScrollback &&
          unloadQueuedRevision !== snapshotRevision,
      },
    );
    const unsubscribePreferences = usePrefsStore.subscribe((state, previous) => {
      if (state.terminalFileLinkActivation !== previous.terminalFileLinkActivation) {
        term.options.altClickMovesCursor = altClickMovesCursorForFileLinkActivation(
          state.terminalFileLinkActivation,
          IS_MAC,
        );
      }
      if (
        previous.autoReconnectRemote &&
        !state.autoReconnectRemote &&
        autoReconnectTimer !== undefined
      ) {
        clearTimeout(autoReconnectTimer);
        autoReconnectTimer = undefined;
        autoReconnectAttemptsRef.current = Math.max(
          0,
          autoReconnectAttemptsRef.current - 1,
        );
        term.write(
          `\x1b[1;36mAutomatic reconnect disabled. ${reconnectPrompt(diagnosable)}\x1b[0m\r\n`,
        );
      }
    });

    const openSocket = (attachTerminalId?: string) => {
      const socket = new WebSocket(wsUrl('/ws/terminal'), wsProtocols());
      const attachingExistingSession = !!attachTerminalId;
      let socketFailed = false;
      /** A tmux/screen reattach held back until the host's login sequence is done. */
      let pendingReattach: string | undefined;
      /** What the far end called itself is from this very session. */
      let programTitleCurrent = attachingExistingSession;
      if (!attachingExistingSession) {
        updateTab(tab.id, { loginSequence: undefined, pasteStopNoted: undefined });
        // A new shell: what programs reported in the old one no longer applies.
        programStatus.reset();
      }
      diagnosable = false;
      ws = socket;
      wsRef.current = socket;
      rexColorsRef.current = false;
      // What a server said of the size, and what it was asked, held for the socket before.
      pinRef.current = null;
      wantedRef.current = null;
      setPinned(null);
      socket.binaryType = 'arraybuffer';
      socket.onopen = () => {
        // The pane is usually laid out by the time the socket opens, even when
        // it was not when the terminal mounted. Measure now so the remote PTY
        // starts at the size on screen instead of being resized a beat later.
        if (!fitted) fitted = fitTerminal();
        // Read the preference at send time, the way dialConnection does, so a
        // change made while this socket was opening still applies.
        const profile =
          tab.profile.kind === 'ssh'
            ? { ...tab.profile, ...sshKeepalivePrefField() }
            : tab.profile;
        socket.send(JSON.stringify(
          attachTerminalId
            ? {
                op: 'attach',
                terminalId: attachTerminalId,
                cols: term.cols,
                rows: term.rows,
              }
            : {
                op: 'connect',
                profile,
                freshTransport: tab.freshTransport,
                title: titleRef.current,
                // Restored by the remote shell's startup files, not typed in.
                cwd: reconnectCwd,
                // Back by itself, with its workspace or after a drop: a Rex
                // terminal is then attached to as it is, and nothing is started.
                ...(unattended ? { unattended: true } : {}),
                cols: term.cols,
                rows: term.rows,
              },
        ));
        // Catch up on a rename made while no renderer was attached.
        if (attachTerminalId) {
          socket.send(JSON.stringify({ op: 'set-title', title: titleRef.current }));
        }
      };
      socket.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          clearTransientStatus();
          notifyOutput(tab.id);
          receivedTerminalOutput = true;
          if (!programTitleCurrent) {
            // Only now: while a host cannot be reached, its tab keeps its name.
            programTitleCurrent = true;
            programTitles.reset();
            showProgramTitle(undefined);
          }
          snapshotChanges.output();
          if (waitingForTerminalOutput) {
            waitingForTerminalOutput = false;
            if (!transportSuspect) {
              updateTab(tab.id, {
                status: 'connected',
                failureReason: undefined,
                disconnectReason: undefined,
              });
            }
          }
          term.write(new Uint8Array(ev.data));
          return;
        }
        if (typeof ev.data !== 'string') return;
        let ctl: TerminalServerMessage;
        try {
          ctl = JSON.parse(ev.data) as TerminalServerMessage;
        } catch {
          term.write(ev.data);
          return;
        }
        switch (ctl.op) {
          case 'session':
            terminalId = ctl.terminalId;
            updateTab(tab.id, { terminalId: ctl.terminalId });
            break;
          case 'transfer-ready': {
            const pending = transferPreparation;
            if (pending) {
              // WebSocket frames are ordered, but xterm applies writes
              // asynchronously. Drain all pre-freeze output before snapshotting.
              term.write('', () => {
                if (transferPreparation === pending) settleTransferPreparation(true);
              });
            }
            break;
          }
          case 'status': {
            if (!ready && !transportSuspect) {
              updateTab(tab.id, {
                status: 'connecting',
                connId: undefined,
                failureReason: undefined,
                disconnectReason: undefined,
              });
            }
            clearTransientStatus();
            if (ctl.transient) {
              const message = terminalNotice(ctl.message).slice(
                0,
                Math.max(1, term.cols - 1),
              );
              term.write(`\r\x1b[90m${message}\x1b[0m`);
              transientStatusVisible = true;
            } else {
              term.write(`\x1b[90m${ctl.message}\x1b[0m\r\n`);
            }
            break;
          }
          case 'connection-health':
            transportSuspect = ctl.state === 'suspect';
            if (transportSuspect) {
              updateTab(tab.id, {
                status: 'interrupted',
                failureReason: 'The SSH transport is not responding.',
                disconnectReason: undefined,
              });
            } else if (ready) {
              updateTab(tab.id, {
                status: waitingForTerminalOutput ? 'connecting' : 'connected',
                failureReason: undefined,
                disconnectReason: undefined,
              });
            }
            break;
          case 'auth-prompt':
            sawAuthPrompt = true;
            setAuthPrompt({
              name: ctl.name,
              instructions: ctl.instructions,
              host: ctl.host,
              prompts: ctl.prompts,
              purpose: ctl.purpose,
              rememberPassword: ctl.rememberPassword,
              skipLabel: ctl.skipLabel,
            });
            break;
          case 'host-key':
            setHostKey(ctl);
            break;
          case 'ready': {
            ready = true;
            terminalInputReadyRef.current = true;
            if (!attachingExistingSession || readyAt === 0) readyAt = Date.now();
            if (!attachingExistingSession) rendererReattachAttempts = 0;
            if (rendererStableTimer !== undefined) clearTimeout(rendererStableTimer);
            rendererStableTimer = setTimeout(() => {
              rendererStableTimer = undefined;
              rendererReattachAttempts = 0;
            }, AUTO_RECONNECT_STABLE_MS);
            if (rendererReattachTimer !== undefined) {
              clearTimeout(rendererReattachTimer);
              rendererReattachTimer = undefined;
            }
            if (interruptionTimer !== undefined) {
              clearTimeout(interruptionTimer);
              interruptionTimer = undefined;
            }
            clearTransientStatus();
            // A reattached renderer replays `ready`; its summary is already on screen.
            if (
              !attachingExistingSession &&
              ctl.summary &&
              usePrefsStore.getState().sshSessionSummary
            ) {
              term.write(formatSshSessionSummary(ctl.summary));
            }
            waitingForTerminalOutput = pendingTransferId
              ? false
              : shouldWaitForTerminalOutput(tab.profile.kind, receivedTerminalOutput);
            const sftpAvailable =
              tab.profile.kind === 'ssh' ? ctl.sftpAvailable !== false : undefined;
            // Clear only the token this connect carried: a ready outracing the
            // effect teardown must not erase a newer gesture's token.
            const tokenUnchanged =
              useTabsStore
                .getState()
                .tabs.find((candidate) => candidate.id === tab.id)
                ?.freshTransport === tab.freshTransport;
            updateTab(tab.id, {
              status: transportSuspect
                ? 'interrupted'
                : waitingForTerminalOutput
                  ? 'connecting'
                  : 'connected',
              failureReason: undefined,
              disconnectReason: undefined,
              // Only SSH transport IDs are valid SFTP/forwarding lease keys.
              connId: tab.profile.kind === 'ssh' ? ctl.connId : undefined,
              sftpAvailable,
              systemOpenSsh: ctl.systemOpenSsh,
              ...(ctl.wsl
                ? { wsl: { distribution: ctl.wsl.distribution, home: ctl.wsl.home } }
                : {}),
              transferId: undefined,
              // The replacement connection is live; retries from here on may
              // multiplex normally again.
              ...(tokenUnchanged ? { freshTransport: undefined } : {}),
            });
            if (ctl.wsl) {
              void queryClient.invalidateQueries({ queryKey: WSL_DISTRIBUTIONS_KEY });
              const started = useTabsStore.getState().tabs.find((candidate) => candidate.id === tab.id);
              // Until its shell reports a folder; some never do. A terminal a
              // server keeps is wherever it was left, which its server tells.
              const kept = tab.profile.kind === 'local' && isKeptTarget(tab.profile.environment);
              if (!started?.terminalCwd && !kept) {
                updateTab(tab.id, { terminalCwd: wslWindowsPath(ctl.wsl.cwd, ctl.wsl.distribution) });
              }
            }
            if (pendingTransferId) {
              completeTabTransfer(pendingTransferId);
              pendingTransferId = undefined;
            }
            if (ctl.kept) {
              // Reconnecting or restoring the tab returns to this very terminal.
              rexTabAttached(tab.id, ctl.kept);
              // The server answers programs that ask for the colors; they are this window's.
              rexColorsRef.current = true;
              socket.send(JSON.stringify({ op: 'colors', ...themeColors(term.options.theme ?? {}) }));
            }
            const current = useTabsStore
              .getState()
              .tabs.find((candidate) => candidate.id === tab.id);
            if (
              !attachingExistingSession &&
              current?.profile?.kind === 'ssh' &&
              current.reconnectMode &&
              // A terminal a server keeps is back as it was; there is no shell to type a reattach into.
              !isKeptTarget(current.profile.environment)
            ) {
              // The server announces a login sequence before `ready`; the
              // multiplexer reattaches once the sequence has logged in.
              if (current.loginSequence) pendingReattach = reattachCommand(current.reconnectMode);
              else socket.send(encoder.encode(reattachCommand(current.reconnectMode)));
            }
            flushPendingInput();
            break;
          }
          case 'login-sequence': {
            const wasRunning = !!useTabsStore
              .getState()
              .tabs.find((candidate) => candidate.id === tab.id)?.loginSequence;
            if (ctl.state === 'running') {
              updateTab(tab.id, {
                loginSequence: { step: ctl.step, steps: ctl.steps, detail: ctl.detail },
              });
              break;
            }
            updateTab(tab.id, { loginSequence: undefined });
            // A vault prompt the sequence opened has nothing left to answer.
            if (ready) setAuthPrompt(null);
            const reattach = pendingReattach;
            pendingReattach = undefined;
            if (ctl.state === 'done') {
              if (reattach) socket.send(encoder.encode(reattach));
              break;
            }
            // A renderer that reattaches after the sequence ended has the note on screen already.
            if (!wasRunning) break;
            const notice =
              ctl.state === 'failed'
                ? `\x1b[33m[login sequence stopped: ${terminalNotice(ctl.message ?? `step ${ctl.step} failed`).replace(/\.$/, '')}]\x1b[0m\r\n`
                : `\x1b[90m[login sequence cancelled at step ${ctl.step} of ${ctl.steps}]\x1b[0m\r\n`;
            // Measured after the output already queued, so the note starts on a line of its own.
            term.write('', () => {
              term.write(`${term.buffer.active.cursorX === 0 ? '' : '\r\n'}${notice}`);
            });
            break;
          }
          case 'logging-state':
            updateTab(tab.id, {
              loggingEnabled: ctl.enabled,
              sessionLogId: ctl.sessionId,
              loggingWarning: ctl.warning,
              loggingPaused: ctl.paused,
              captureInput: ctl.captureInput,
              logFilePath: ctl.filePath,
            });
            if (ctl.warning) showToast('warning', ctl.warning);
            else if (announceLogFileRef.current && ctl.filePath) {
              showToast('success', `Logging to ${ctl.filePath}`);
            }
            announceLogFileRef.current = false;
            break;
          case 'break-result':
            if (!ctl.ok) {
              const notice = `\x1b[33m[${terminalNotice(ctl.message ?? 'BREAK was not sent')}]\x1b[0m\r\n`;
              term.write(term.buffer.active.cursorX > 0 ? `\r\n${notice}` : notice);
            }
            break;
          case 'kept-session':
            // The server said so itself: the tab and the lists follow now, not at the next look.
            rexTabNews(tab.id, ctl.name);
            break;
          case 'terminal-cwd':
            // A shell in a tmux pane seldom reports its folder; tmux knows it all the same.
            if (ctl.cwd.startsWith('/')) followCwd(ctl.cwd);
            break;
          case 'terminal-size': {
            // The size the pane has on the server, which is what its program draws for.
            const fits = fittingSize();
            const same = !!fits && fits.cols === ctl.cols && fits.rows === ctl.rows;
            // Before the terminal takes the size, so that it is not asked for as this window's own.
            pinRef.current = same ? null : { cols: ctl.cols, rows: ctl.rows };
            showPinned(pinRef.current, fits);
            if (term.cols !== ctl.cols || term.rows !== ctl.rows) term.resize(ctl.cols, ctl.rows);
            break;
          }
          case 'rex-open': {
            const { id } = ctl;
            const current = useTabsStore.getState().tabs.find((candidate) => candidate.id === tab.id);
            void openRexLink(
              ctl.url,
              {
                tabId: tab.id,
                title: tabTitle(current ?? tab),
                remote: tab.profile.kind === 'ssh',
                connId: tab.profile.kind === 'ssh' ? current?.connId : undefined,
              },
              (result) => {
                if (socket.readyState !== WebSocket.OPEN) return;
                socket.send(JSON.stringify({ op: 'rex-open-result', id, ...result }));
              },
            );
            break;
          }
          case 'exit':
            exitMessage = ctl;
            if (currentTab()?.wsl) {
              void queryClient.invalidateQueries({ queryKey: WSL_DISTRIBUTIONS_KEY });
            }
            programStatus.sessionEnded();
            break;
          case 'paste-progress':
            if (ctl.state !== 'running') pacedPastePending = false;
            setPasteProgress(
              tab.id,
              ctl.state === 'running'
                ? { line: ctl.line, lines: ctl.lines, sent: ctl.sent, total: ctl.total }
                : undefined,
            );
            // Noted once, also when no window was attached at the stop: a returning one is sent it again.
            if (ctl.state === 'stopped' && markPasteStopNoted(tab.id, ctl.stopId)) {
              const notice = pasteStoppedNotice(ctl.message);
              // Measured after the output already queued, so the note starts on a line of its own.
              term.write('', () => {
                term.write(`${term.buffer.active.cursorX === 0 ? '' : '\r\n'}${notice}`);
              });
            }
            break;
        }
      };
      socket.onerror = () => {
        socketFailed = true;
      };
      socket.onclose = (event) => {
        terminalInputReadyRef.current = false;
        if (wsRef.current === socket) wsRef.current = null;
        // A reattached renderer is sent the progress again.
        pacedPastePending = false;
        setPasteProgress(tab.id, undefined);
        if (disposed) return;
        clearTransientStatus();
        const reason =
          socketFailed && !ready && !exitMessage
            ? 'Could not reach the Muxus backend.'
            : connectionFailureReason(exitMessage, event);
        const reasonKind = exitMessage?.reason ?? (ready ? 'disconnected' : 'failed');
        setAuthPrompt(null);
        setHostKey(null);

        // Cross-window handoff intentionally replaces this renderer. The
        // destination owns the terminal now and will retire this source tab.
        if (event.code === 1000 && event.reason === 'terminal transferred') return;

        // A renderer socket can be severed by laptop sleep while the backend
        // PTY/channel is still healthy. Reuse its stable id before considering
        // a replacement connection or shell.
        if (!exitMessage && terminalId) {
          const delay = rendererReattachDelayMs(rendererReattachAttempts);
          if (delay !== undefined) {
            rendererReattachAttempts += 1;
            updateTab(tab.id, {
              status: 'interrupted',
              failureReason: reason,
              disconnectReason: undefined,
            });
            rendererReattachTimer = setTimeout(() => {
              rendererReattachTimer = undefined;
              if (!disposed && terminalId) openSocket(terminalId);
            }, delay);
            return;
          }
        }

        const showFinalState = () => {
          // A drop after a stable stretch is a fresh incident, not one more
          // failure of the previous redial chain.
          if (readyAt !== 0 && Date.now() - readyAt >= AUTO_RECONNECT_STABLE_MS) {
            autoReconnectAttemptsRef.current = 0;
          }
          const redialDelay = autoReconnectDelayMs({
            enabled: usePrefsStore.getState().autoReconnectRemote,
            profileKind: tab.profile.kind,
            reason: reasonKind,
            attempts: autoReconnectAttemptsRef.current,
            sawAuthPrompt,
          });
          term.write(
            `\r\n\x1b[${reasonKind === 'completed' ? '33' : '31'}m[${
              sessionEndHeading(tab.profile.kind, reasonKind)
            }: ${terminalNotice(reason)}]\x1b[0m\r\n`,
          );
          diagnosable = canDiagnoseConnection(tab.profile.kind, reasonKind);
          if (redialDelay === undefined) {
            term.write(`\x1b[1;36m${reconnectPrompt(diagnosable, tab.profile.kind)}\x1b[0m\r\n`);
          } else {
            autoReconnectAttemptsRef.current += 1;
            term.write(
              `\x1b[1;36m${autoReconnectNotice(redialDelay, autoReconnectAttemptsRef.current, diagnosable)}\x1b[0m\r\n`,
            );
            autoReconnectTimer = setTimeout(() => {
              autoReconnectTimer = undefined;
              if (!usePrefsStore.getState().autoReconnectRemote) {
                autoReconnectAttemptsRef.current = Math.max(
                  0,
                  autoReconnectAttemptsRef.current - 1,
                );
                return;
              }
              const state = useTabsStore.getState();
              const current = state.tabs.find((candidate) => candidate.id === tab.id);
              if (current?.status !== 'closed') return;
              state.reconnect([tab.id], {
                ...(current.reconnectMode ? { reattach: current.reconnectMode } : {}),
                unattended: true,
              });
            }, redialDelay);
          }
          updateTab(tab.id, {
            status: 'closed',
            connId: undefined,
            terminalId: undefined,
            logFilePath: undefined,
            failureReason: reason,
            disconnectReason: reasonKind,
            loginSequence: undefined,
          });
          // Unsaved remote files still ask first; kept, the tab stays as ended above.
          if (
            closesTabOnExit({
              enabled: usePrefsStore.getState().closeTabOnCleanExit,
              profileKind: tab.profile.kind,
              pinned: !!useTabsStore.getState().tabs.find((candidate) => candidate.id === tab.id)?.pinned,
              exit: exitMessage,
            })
          ) {
            void requestCloseTabs([tab.id]);
          }
        };

        if (!shouldDelayConnectionLost(exitMessage, ready)) {
          showFinalState();
          return;
        }

        updateTab(tab.id, {
          status: 'interrupted',
          connId: undefined,
          terminalId: undefined,
          logFilePath: undefined,
          failureReason: reason,
          disconnectReason: reasonKind,
          loginSequence: undefined,
        });
        interruptionTimer = setTimeout(() => {
          const current = useTabsStore
            .getState()
            .tabs.find((candidate) => candidate.id === tab.id);
          if (current?.status !== 'interrupted') return;
          showFinalState();
        }, CONNECTION_INTERRUPTION_GRACE_MS);
      };
    };

    // Replay what this tab showed before — buffer carried over a reconnect,
    // or the stored snapshot on the first mount of a restored tab — and only
    // then let the new session write, so its output lands below the divider.
    const boot = async () => {
      let replay = carryBufferRef.current;
      carryBufferRef.current = null;
      if (
        replay === null &&
        tab.restored &&
        !snapshotFetchedRef.current &&
        usePrefsStore.getState().restoreScrollback
      ) {
        const fetched = await fetchTerminalSnapshot(tab.id);
        // A torn-down run must not latch the ref: the replacement effect run
        // repeats the fetch instead of silently restoring nothing.
        if (disposed) return;
        snapshotFetchedRef.current = true;
        replay = fetched;
      }
      if (replay) {
        term.write(replay);
        term.write(TERMINAL_HISTORY_DIVIDER);
      }
      if (shouldConnect) {
        openSocket(pendingTransferId ? terminalId : undefined);
      } else {
        term.write('\x1b[90m[restored session]\x1b[0m\r\n');
        term.write('\x1b[1;36mPress any key to reconnect\x1b[0m\r\n');
      }
    };
    void boot();

    const reconnectFromTerminalInput = (): boolean => {
      const state = useTabsStore.getState();
      const current = state.tabs.find((candidate) => candidate.id === tab.id);
      if (!current?.profile || current.status !== 'closed') return false;
      state.reconnect(
        [tab.id],
        current.reconnectMode ? { reattach: current.reconnectMode } : undefined,
      );
      return true;
    };

    // Checks run from the backend against the first hop; the report lands
    // below the failure, followed by the prompt again. A pending automatic
    // reconnect waits for the user instead of redialling over the report.
    const diagnoseFromTerminalInput = () => {
      if (diagnosis) return;
      const profile = useTabsStore
        .getState()
        .tabs.find((candidate) => candidate.id === tab.id)?.profile;
      if (profile?.kind !== 'ssh' && profile?.kind !== 'telnet') return;
      if (autoReconnectTimer !== undefined) {
        clearTimeout(autoReconnectTimer);
        autoReconnectTimer = undefined;
        autoReconnectAttemptsRef.current = Math.max(0, autoReconnectAttemptsRef.current - 1);
      }
      const controller = new AbortController();
      diagnosis = controller;
      term.write(`\r\n${DIAGNOSIS_PROGRESS}`);
      const settle = (text: string) => {
        if (disposed || controller.signal.aborted) return;
        diagnosis = undefined;
        term.write(`\r\x1b[2K${text}\x1b[1;36m${reconnectPrompt(true)}\x1b[0m\r\n`);
      };
      diagnoseConnection(profile, controller.signal).then(
        (report) => settle(formatConnectionDiagnostics(report)),
        (err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          settle(`\x1b[31m[diagnostics failed: ${terminalNotice(message)}]\x1b[0m\r\n`);
        },
      );
    };

    const handleEndedSessionInput = (data: string) => {
      if (diagnosable && isDiagnoseKey(data)) {
        diagnoseFromTerminalInput();
        return;
      }
      reconnectFromTerminalInput();
    };

    // onKey fires synchronously before onData and carries the DOM event that
    // produced the encoded bytes. Keep it only long enough to normalize that
    // one emission; protocol replies and programmatic input have no key event.
    let inputKeyEvent: KeyboardEvent | undefined;
    const onKey = term.onKey(({ domEvent }) => {
      inputKeyEvent = domEvent;
    });
    const onData = term.onData((data) => {
      // The server has answered the picture already.
      if (mutedReplies && isGraphicsReply(data)) return;
      const normalized = normalizeTerminalKeyboardInput(data, inputKeyEvent, IS_MAC);
      inputKeyEvent = undefined;
      // xterm's own paste of an unpaced paste, which mirrored terminals paste themselves.
      const pasted = suppressNextInputBroadcastRef.current;
      suppressNextInputBroadcastRef.current = false;
      const sent = pasted
        ? sendInput(
            term.modes.bracketedPasteMode
              ? normalized
              : withEnterKey(normalized, currentInputModes().enterKey),
          )
        : sendKeyboardInput(normalized);
      if (sent) {
        if (!pasted) broadcastTerminalInput(tab.id, normalized);
      } else {
        handleEndedSessionInput(normalized);
      }
    });
    const onBinary = term.onBinary((data) => {
      const bytes = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i) & 0xff;
      if (sendInput(bytes)) broadcastTerminalInput(tab.id, bytes);
      else reconnectFromTerminalInput();
    });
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

    return () => {
      disposed = true;
      settleTransferPreparation(false);
      clearInterval(snapshotTimer);
      if (quietSnapshotTimer !== undefined) clearTimeout(quietSnapshotTimer);
      snapshotChanges.dispose();
      unregisterUnloadFlush();
      unsubscribePreferences();
      // The buffer outlives this socket generation: a reconnect replays it in
      // place, and the stored copy keeps the tail output a restart would lose.
      if (usePrefsStore.getState().restoreScrollback) {
        const data = serializeScrollback(serialize);
        carryBufferRef.current = data ?? null;
        if (snapshotDirty && data !== undefined) {
          void putTerminalSnapshot(tab.id, data);
        }
      } else {
        carryBufferRef.current = null;
      }
      if (fitTimer !== undefined) clearTimeout(fitTimer);
      observer.disconnect();
      unregister();
      el.removeEventListener('paste', onNativePaste, true);
      el.removeEventListener('wheel', onWheel, true);
      onKey.dispose();
      onData.dispose();
      onBinary.dispose();
      onResize.dispose();
      onSelection.dispose();
      el.removeEventListener('copy', onNativeCopy, { capture: true });
      onSearchResults.dispose();
      mutedReplies?.dispose();
      commandTracker.dispose();
      programStatus.dispose();
      programTitles.dispose();
      cwdTracker?.dispose();
      links.dispose();
      keywordHighlighterRef.current?.dispose();
      if (interruptionTimer !== undefined) clearTimeout(interruptionTimer);
      if (rendererReattachTimer !== undefined) clearTimeout(rendererReattachTimer);
      if (rendererStableTimer !== undefined) clearTimeout(rendererStableTimer);
      if (autoReconnectTimer !== undefined) clearTimeout(autoReconnectTimer);
      diagnosis?.abort();
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        closeTerminalWebSocket(ws);
      }
      if (sessionPasteRef.current === pasteIntoSession) sessionPasteRef.current = null;
      setPasteProgress(tab.id, undefined);
      term.dispose();
      searchRef.current = null;
      imageRef.current = null;
      webglAddonRef.current = null;
      keywordHighlighterRef.current = null;
      termRef.current = null;
      terminalInputReadyRef.current = false;
      wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, generation]);

  // Implicit CR is xterm's convertEol: live like the keys, and a device can still switch it with LNM.
  useEffect(() => {
    const term = termRef.current;
    if (term) term.options.convertEol = implicitCr;
  }, [implicitCr, generation]);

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
  }, [monoFontSize, fontFamily, lineHeight, cursorBlink, cursorStyle, scrollback, terminalTheme, generation]);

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
    void import('@xterm/addon-webgl')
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
    return () => {
      cancelled = true;
      document.fonts.removeEventListener('loadingdone', onFontsLoaded);
    };
  }, [webglRenderer, generation]);

  useEffect(() => {
    keywordHighlighterRef.current?.setRules(keywordHighlights);
  }, [keywordHighlights, generation]);

  useEffect(() => {
    if (!searchOpen) return;
    requestAnimationFrame(() => searchInputRef.current?.focus());
  }, [searchOpen]);

  useEffect(() => {
    if (searchRequest === lastSearchRequestRef.current) return;
    lastSearchRequestRef.current = searchRequest;
    setSearchOpen(true);
  }, [searchRequest]);

  useEffect(() => {
    const search = searchRef.current;
    if (!search) return;
    if (!searchOpen || !searchQuery) {
      search.clearDecorations();
      setSearchResult({ resultIndex: -1, resultCount: 0 });
      return;
    }
    search.findNext(searchQuery, { ...searchOptions, incremental: true });
  }, [searchOpen, searchQuery, searchOptions]);

  // Refit when this tab becomes visible (display:none panes have zero size).
  useEffect(() => {
    if (imageRef.current) {
      imageRef.current.storageLimit = active
        ? ACTIVE_IMAGE_STORAGE_MB
        : BACKGROUND_IMAGE_STORAGE_MB;
    }
    if (active) {
      requestAnimationFrame(() => {
        fitTerminal();
        termRef.current?.focus();
      });
    }
  }, [active, generation]);

  const answerAuth = (response: AuthPromptResult | null) => {
    setAuthPrompt(null);
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    // Cancelling is said to the backend rather than done by closing the
    // socket: a closed socket looks like a dropped window, which reattaches
    // to the waiting login and is shown this prompt again.
    ws.send(
      JSON.stringify(
        response === null
          ? { op: 'auth-response', answers: [], cancelled: true }
          : { op: 'auth-response', ...response },
      ),
    );
  };

  function cancelLoginSequence(): boolean {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify({ op: 'cancel-login-sequence' }));
    return true;
  }

  const answerHostKey = (accept: boolean) => {
    setHostKey(null);
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 'host-key-response', accept }));
  };

  const closeCtxMenu = () => {
    setCtxMenu(null);
    termRef.current?.focus();
  };

  return (
    <Box
      {...fileDrop.handlers}
      sx={{ height: '100%', minHeight: 0, position: 'relative' }}
    >
      <Box
        ref={containerRef}
        onMouseDownCapture={(event) => {
          if (event.button !== 2) return;
          takeRightClickForImage(event);
          // Firefox runs xterm's right-click handler on mousedown.
          prepareRightClick(event);
        }}
        onPointerEnter={noteClipboardBeforeRightClick}
        onPointerMove={noteClipboardBeforeRightClick}
        onContextMenuCapture={prepareRightClick}
        onContextMenu={onContextMenu}
        onMouseUpCapture={(event) => {
          const outcome = middleClick(event);
          // Linux pastes its selection as the button comes up, unless the release was handled.
          if (outcome === 'nothing') event.preventDefault();
          if (outcome !== 'selection') return;
          // The paste event follows in this same turn of the event loop, so the
          // mark comes down right after it.
          selectionPasteRef.current = true;
          window.setTimeout(() => {
            selectionPasteRef.current = false;
          }, 0);
        }}
        onAuxClick={(event) => {
          if (middleClick(event) === 'paste') pasteFromClipboard();
        }}
        sx={{
          height: '100%',
          bgcolor: terminalTheme.background,
          // A pane tmux keeps larger than this tab has room for is scrolled to, not cut off.
          overflow: pinned ? 'auto' : 'hidden',
          // No frame of its own: the pane's sheet is the terminal's edge.
          '& .xterm': { height: '100%', p: '8px 6px 6px 10px' },
          // xterm.css defaults the viewport to #000, which shows through the
          // .xterm padding as a black ring around the canvas.
          '& .xterm .xterm-viewport': {
            backgroundColor: 'transparent',
            // xterm scrolls with a scrollbar of its own. Its stylesheet still asks
            // the browser for one here, which never moves and shows as an empty
            // track with arrow buttons on Linux and Windows.
            scrollbarWidth: 'none',
            '&::-webkit-scrollbar': { display: 'none' },
          },
          // The slider fills the 14px the marks beside it need. Draw it as the
          // slim rounded thumb every other list of the app scrolls with.
          '& .xterm .xterm-scrollable-element > .xterm-scrollbar > .xterm-slider': {
            boxSizing: 'border-box',
            border: '4px solid transparent',
            borderRadius: '7px',
            backgroundClip: 'padding-box',
          },
          // The DOM renderer lets each row overflow vertically (inline style),
          // but the box-drawing face overshoots the cell so lines meet at any
          // line height and relies on the row cutting that off. Without the
          // clip, │ ┃ ╎ reach into the rows above and below: an indent guide
          // sticks out past its block.
          '& .xterm .xterm-rows > div': { overflowY: 'clip !important' },
          // xterm's input textarea is invisible, yet Chromium blinks its caret:
          // every blink wakes the compositor and the GPU process while focused.
          '& .xterm .xterm-helper-textarea': { caretAnimation: 'manual' },
        }}
      />
      {searchOpen && (
        <Paper
          elevation={8}
          sx={{
            position: 'absolute',
            zIndex: 6,
            top: 8,
            right: 12,
            display: 'flex',
            alignItems: 'center',
            gap: 0.25,
            p: 0.5,
            border: 1,
            borderColor: 'divider',
          }}
        >
          <TextField
            inputRef={searchInputRef}
            size="small"
            placeholder="Find in terminal"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setSearchOpen(false);
                termRef.current?.focus();
              } else if (event.key === 'Enter' && searchQuery) {
                if (event.shiftKey) searchRef.current?.findPrevious(searchQuery, searchOptions);
                else searchRef.current?.findNext(searchQuery, searchOptions);
              }
            }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon sx={{ fontSize: 17 }} />
                  </InputAdornment>
                ),
                endAdornment: searchQuery ? (
                  <InputAdornment position="end">
                    <Typography variant="caption" color="textSecondary" sx={{ whiteSpace: 'nowrap' }}>
                      {searchResult.resultCount > 0
                        ? `${searchResult.resultIndex + 1}/${searchResult.resultCount}`
                        : 'No matches'}
                    </Typography>
                  </InputAdornment>
                ) : undefined,
              },
            }}
            sx={{ width: 240 }}
          />
          <Tooltip title="Match case">
            <ToggleButton
              value="case"
              size="small"
              selected={searchCase}
              onChange={() => setSearchCase((v) => !v)}
              sx={{ px: 0.75, py: 0.25, fontSize: 12, textTransform: 'none', border: 0 }}
            >
              Aa
            </ToggleButton>
          </Tooltip>
          <Tooltip title="Whole word">
            <ToggleButton
              value="word"
              size="small"
              selected={searchWord}
              onChange={() => setSearchWord((v) => !v)}
              sx={{ px: 0.75, py: 0.25, fontSize: 12, textTransform: 'none', border: 0 }}
            >
              W
            </ToggleButton>
          </Tooltip>
          <Tooltip title="Regular expression">
            <ToggleButton
              value="regex"
              size="small"
              selected={searchRegex}
              onChange={() => setSearchRegex((v) => !v)}
              sx={{ px: 0.75, py: 0.25, fontSize: 12, textTransform: 'none', border: 0 }}
            >
              .*
            </ToggleButton>
          </Tooltip>
          <Tooltip title="Previous match (Shift+Enter)">
            <span>
              <IconButton
                size="small"
                aria-label="Previous terminal search match"
                disabled={!searchQuery}
                onClick={() => searchRef.current?.findPrevious(searchQuery, searchOptions)}
              >
                <KeyboardArrowUpIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Next match (Enter)">
            <span>
              <IconButton
                size="small"
                aria-label="Next terminal search match"
                disabled={!searchQuery}
                onClick={() => searchRef.current?.findNext(searchQuery, searchOptions)}
              >
                <KeyboardArrowDownIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <IconButton
            size="small"
            aria-label="Close terminal search"
            onClick={() => {
              setSearchOpen(false);
              termRef.current?.focus();
            }}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </Paper>
      )}
      {pinned?.noted ? (
        <Tooltip title="tmux decides how large this pane is: another client of its session, or the panes beside it, have a say. It takes the size of this tab when it can.">
          <Typography
            variant="caption"
            sx={{
              position: 'absolute',
              zIndex: 5,
              right: 14,
              bottom: 6,
              px: 0.75,
              borderRadius: 1,
              fontSize: 11,
              color: 'text.secondary',
              bgcolor: 'background.paper',
              border: 1,
              borderColor: 'divider',
              opacity: 0.85,
              cursor: 'default',
            }}
          >
            {pinned.cols}×{pinned.rows}
          </Typography>
        </Tooltip>
      ) : null}
      {fileDrop.overlay}
      <TerminalMenu
        open={!!ctxMenu}
        onClose={closeCtxMenu}
        anchorReference="anchorPosition"
        anchorPosition={ctxMenu ?? undefined}
      >
        <MenuItem
          disabled={!ctxMenu?.selection}
          onClick={() => {
            const term = termRef.current;
            const selection = ctxMenu?.selection;
            if (term && selection) {
              void copyToClipboard(selection).then((ok) => {
                if (ok) term.clearSelection();
              });
            }
            closeCtxMenu();
          }}
        >
          <ListItemIcon>
            <ContentCopyIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Copy</ListItemText>
          <ChordHint chord={copyChord} />
        </MenuItem>
        <MenuItem
          onClick={() => {
            closeCtxMenu();
            pasteFromClipboard();
          }}
        >
          <ListItemIcon>
            <ContentPasteIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Paste</ListItemText>
          <ChordHint chord={pasteChord} />
        </MenuItem>
        <SpecialKeyMenuItem tab={tab} onClose={closeCtxMenu} />
        <Divider />
        <MenuItem
          onClick={() => {
            termRef.current?.selectAll();
            setCtxMenu(null);
          }}
        >
          <ListItemIcon>
            <SelectAllIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Select all</ListItemText>
        </MenuItem>
        <MenuItem
          onClick={() => {
            closeCtxMenu();
            setSearchOpen(true);
          }}
        >
          <ListItemIcon>
            <SearchIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Find</ListItemText>
        </MenuItem>
        <Divider />
        {/* The new pane takes the keyboard, so the menu does not hand it back to this one. */}
        <SplitMenuItems tab={tab} onClose={() => setCtxMenu(null)} />
        <MenuItem
          onClick={() => {
            saveTerminalOutput(tab.id, 'text');
            closeCtxMenu();
          }}
        >
          <ListItemIcon>
            <DescriptionOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Save output as text…</ListItemText>
        </MenuItem>
        <MenuItem
          onClick={() => {
            saveTerminalOutput(tab.id, 'html');
            closeCtxMenu();
          }}
        >
          <ListItemIcon>
            <CodeOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Save output as HTML…</ListItemText>
        </MenuItem>
        <MenuItem
          onMouseEnter={() => void loadCompareDialog()}
          onFocus={() => void loadCompareDialog()}
          onClick={() => {
            const term = termRef.current;
            const selection = ctxMenu?.selection;
            if (term) {
              openCompare(() => terminalCompareText(tabTitle(tab), selection || bufferText(term.buffer.active), !!selection));
            }
            setCtxMenu(null);
          }}
        >
          <ListItemIcon>
            <CompareArrowsIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Compare with…</ListItemText>
        </MenuItem>
        <Divider />
        <MenuItem
          onClick={() => {
            termRef.current?.clear();
            closeCtxMenu();
          }}
        >
          <ListItemIcon>
            <DeleteSweepOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Clear scrollback</ListItemText>
          <ChordHint chord={clearChord} />
        </MenuItem>
      </TerminalMenu>
      <PasteProgressOverlay tabId={tab.id} />
      {loginSequence ? (
        <Paper
          elevation={6}
          aria-live="polite"
          sx={{
            position: 'absolute',
            zIndex: 5,
            right: 18,
            // Above the paced-paste progress when both are showing.
            bottom: pasting ? 72 : 16,
            maxWidth: 'calc(100% - 36px)',
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            pl: 1.25,
            pr: 0.5,
            py: 0.375,
            border: 1,
            borderColor: 'divider',
          }}
        >
          <CircularProgress size={13} thickness={5} sx={{ flexShrink: 0 }} />
          <Typography variant="caption" noWrap sx={{ minWidth: 0 }}>
            Login sequence {loginSequence.step}/{loginSequence.steps} · {loginSequence.detail}
          </Typography>
          <Button
            size="small"
            onClick={() => {
              cancelLoginSequence();
              termRef.current?.focus();
            }}
            sx={{ flexShrink: 0, minWidth: 0 }}
          >
            Cancel
          </Button>
        </Paper>
      ) : null}
      <AuthPromptDialog request={authPrompt} onSubmit={answerAuth} />
      <HostKeyDialog request={hostKey} onAnswer={answerHostKey} />
      {pendingPaste !== null ? (
        <PasteConfirmDialog
          initialText={pendingPaste.text}
          pacing={pendingPaste.pacing}
          mirrored={pendingPaste.mirrored}
          onCancel={() => {
            setPendingPaste(null);
            pendingPasteResolverRef.current = null;
            pendingPaste.resolve();
          }}
          onConfirm={(text, lineDelayMs) => {
            setPendingPaste(null);
            pendingPasteResolverRef.current = null;
            pasteToTerminal(text, pendingPaste.broadcast, lineDelayMs);
            pendingPaste.resolve();
            termRef.current?.focus();
          }}
        />
      ) : null}
    </Box>
  );
}
