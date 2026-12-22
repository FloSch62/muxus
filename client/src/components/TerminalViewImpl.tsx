import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import CloseIcon from '@mui/icons-material/Close';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import SearchIcon from '@mui/icons-material/Search';
import type { ISearchOptions } from '@xterm/addon-search';
import type { CarriedLogging } from '@muxus/shared';
import '@xterm/xterm/css/xterm.css';
import { copyToClipboard } from '../clipboard.js';
import { usePasteProgressStore } from '../state/paste-progress.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore, type SessionTab } from '../state/tabs.js';
import { focusTab, tabArrival } from '../tab-focus.js';
import { canSearchFor } from '../terminal/find-highlights.js';
import { terminalSelectionText } from '../terminal/selection-text.js';
import { AuthPromptDialog, type AuthPromptRequest, type AuthPromptResult } from './AuthPromptDialog.js';
import { HostKeyDialog, type HostKeyRequest } from './HostKeyDialog.js';
import { PasteProgressOverlay } from './PasteProgress.js';
import { useTerminalDisplay, useLiveTerminalDisplay } from './terminal/useTerminalDisplay.js';
import { useTerminalClipboard } from './terminal/useTerminalClipboard.js';
import { runTerminalSession } from './terminal/terminal-session.js';

const SEARCH_DECORATIONS: ISearchOptions['decorations'] = {
  matchBackground: '#594b24',
  matchOverviewRuler: '#d7b84b',
  activeMatchBackground: '#b77b23',
  activeMatchColorOverviewRuler: '#ffb74d',
};

export default function TerminalViewImpl({ tab, active }: { tab: SessionTab; active: boolean }) {
  const display = useTerminalDisplay(tab);
  const {
    containerRef, termRef, wsRef, findHighlightsRef, searchResult, setSearchResult,
    fitTerminal, terminalTheme, pinned, updateStorageLimit,
  } = display;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const lastSearchRequestRef = useRef(tab.searchRequest);
  /** Automatic redials since the last stable connection; survives remounts of the socket. */
  const autoReconnectAttemptsRef = useRef(0);
  /** Serialized buffer carried across socket generations by a reconnect. */
  const carryBufferRef = useRef<string | null>(null);
  /** Stored history is fetched at most once per mounted tab. */
  const snapshotFetchedRef = useRef(false);
  /** A log file was asked for here, so its start is worth confirming. */
  const announceLogFileRef = useRef(false);
  /** How a dropped session was logged, for the reconnect its countdown leads to. */
  const loggingRef = useRef<CarriedLogging | undefined>(undefined);
  const [authPrompt, setAuthPrompt] = useState<AuthPromptRequest | null>(null);
  const [hostKey, setHostKey] = useState<HostKeyRequest | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCase, setSearchCase] = useState(false);
  const [searchWord, setSearchWord] = useState(false);
  const [searchRegex, setSearchRegex] = useState(false);
  const clipboard = useTerminalClipboard(tab, display, setSearchOpen);
  const { fileDrop, selectionPasteRef, pasteFromClipboard, terminalInputReadyRef } = clipboard;
  const [generation, setGeneration] = useState(tab.connectOnMount ? 1 : 0);
  const reconnectRequest = useTabsStore(
    (s) => s.tabs.find((candidate) => candidate.id === tab.id)?.reconnectRequest ?? 0,
  );
  const lastReconnectRequestRef = useRef(reconnectRequest);
  const updateTab = useTabsStore((s) => s.update);
  const queryClient = useQueryClient();
  const searchRequest = useTabsStore(
    (s) => s.tabs.find((candidate) => candidate.id === tab.id)?.searchRequest ?? 0,
  );
  const loginSequence = useTabsStore(
    (s) => s.tabs.find((candidate) => candidate.id === tab.id)?.loginSequence,
  );
  const pasting = usePasteProgressStore((s) => tab.id in s.byTab);
  const canSearch = canSearchFor(searchQuery, searchRegex);
  const searchOptions = useMemo<ISearchOptions>(
    () => ({
      caseSensitive: searchCase,
      wholeWord: searchWord,
      regex: searchRegex,
      decorations: SEARCH_DECORATIONS,
    }),
    [searchCase, searchWord, searchRegex],
  );

  useEffect(() => {
    if (reconnectRequest === lastReconnectRequestRef.current) return;
    lastReconnectRequestRef.current = reconnectRequest;
    setGeneration((current) => current + 1);
  }, [reconnectRequest]);

  const focusTerminal = useCallback(() => termRef.current?.focus(), [termRef]);

  // A renamed tab renames the session history record it is logging to.
  const titleRef = useRef(tab.title);
  useEffect(() => {
    if (titleRef.current === tab.title) return;
    titleRef.current = tab.title;
    const socket = wsRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ op: 'set-title', title: tab.title }));
    }
  }, [tab.title, wsRef]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    terminalInputReadyRef.current = false;
    const shouldConnect = generation > 0;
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

    const mounted = display.mount(el, active);
    const { term } = mounted;
    clipboard.rightClickSelectsWordDefaultRef.current = term.options.rightClickSelectsWord ?? false;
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

    // Application chords never reach xterm: the shortcut layer consumes them
    // in the capture phase, and anything it declines is encoded for the shell
    // (kitty keyboard protocol included) exactly as if Muxus had no bindings.
    const onSelection = term.onSelectionChange(() => {
      if (findHighlightsRef.current?.searching()) return;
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

    const stopSession = runTerminalSession({
      tab, mounted, display, clipboard, shouldConnect, queryClient, titleRef,
      autoReconnectAttemptsRef, carryBufferRef, snapshotFetchedRef, announceLogFileRef, loggingRef,
      setAuthPrompt, setHostKey, cancelLoginSequence,
    });

    const input = term.textarea;
    return () => {
      stopSession();
      el.removeEventListener('paste', onNativePaste, true);
      onSelection.dispose();
      el.removeEventListener('copy', onNativeCopy, { capture: true });
      mounted.dispose();
      // A dialog or menu that was opened from here gives the keyboard back to this input when it
      // closes. If the session has reconnected meanwhile, the new terminal takes it.
      if (input) input.focus = focusTerminal;
    };
    // Connection options are captured once. Live preferences and title changes have separate effects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, generation]);

  useLiveTerminalDisplay(display, generation);
  useEffect(() => {
    if (searchRequest === lastSearchRequestRef.current) return;
    lastSearchRequestRef.current = searchRequest;
    setSearchOpen(true);
  }, [searchRequest]);

  // Asked for again while it is open, Find takes the keyboard back. A new word replaces the last one.
  useEffect(() => {
    if (!searchOpen) return;
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }, [searchOpen, searchRequest]);

  useEffect(() => {
    const find = findHighlightsRef.current;
    if (!find) return;
    if (!searchOpen || !canSearch) {
      find.clear();
      setSearchResult({ resultIndex: -1, resultCount: 0 });
      return;
    }
    find.start(searchQuery, searchOptions);
  }, [searchOpen, searchQuery, canSearch, searchOptions, generation, findHighlightsRef, setSearchResult]);

  // Refit when this tab becomes visible (display:none panes have zero size).
  const wasActiveRef = useRef(false);
  useEffect(() => {
    // What was pressed in the pane keeps the keyboard, as does a field someone is typing in
    // when the terminal comes to the front or reconnects by itself.
    const polite = !!tabArrival() || (wasActiveRef.current && tab.reconnectUnattended);
    wasActiveRef.current = active;
    updateStorageLimit(active);
    if (!active) return;
    // Another pane can take the keyboard before the frame runs, and keeps it.
    let current = true;
    requestAnimationFrame(() => {
      fitTerminal();
      if (current && (!polite || document.activeElement === document.body)) focusTab(tab.id);
    });
    return () => {
      current = false;
    };
  }, [active, generation, tab.id, tab.reconnectUnattended, updateStorageLimit, fitTerminal]);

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

  const closeSearch = () => {
    setSearchOpen(false);
    focusTerminal();
  };

  const answerHostKey = (accept: boolean) => {
    setHostKey(null);
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 'host-key-response', accept }));
  };

  return (
    <Box
      {...fileDrop.handlers}
      sx={{ height: '100%', minHeight: 0, position: 'relative' }}
    >
      <Box
        ref={containerRef}
        {...clipboard.mouse}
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
            maxWidth: 'calc(100% - 24px)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 0.25,
            p: 0.5,
            border: 1,
            borderColor: 'divider',
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') closeSearch();
          }}
        >
          <TextField
            inputRef={searchInputRef}
            size="small"
            placeholder="Find in terminal"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !canSearch) return;
              if (event.shiftKey) findHighlightsRef.current?.previous(searchQuery, searchOptions);
              else findHighlightsRef.current?.next(searchQuery, searchOptions);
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
                      {!canSearch
                        ? 'Invalid pattern'
                        : searchResult.resultCount > 0
                          ? `${searchResult.resultIndex + 1}/${searchResult.resultCount}`
                          : 'No matches'}
                    </Typography>
                  </InputAdornment>
                ) : undefined,
              },
            }}
            sx={{ width: 240, flexGrow: 1 }}
          />
          {/* A pane too narrow for one row has these below the field. */}
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'flex-end',
              alignItems: 'center',
              gap: 0.25,
              ml: 'auto',
            }}
          >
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
                  disabled={!canSearch}
                  onClick={() => findHighlightsRef.current?.previous(searchQuery, searchOptions)}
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
                  disabled={!canSearch}
                  onClick={() => findHighlightsRef.current?.next(searchQuery, searchOptions)}
                >
                  <KeyboardArrowDownIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
            <IconButton
              size="small"
              aria-label="Close terminal search"
              onClick={closeSearch}
            >
              <CloseIcon fontSize="small" />
            </IconButton>
          </Box>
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
      {clipboard.menu}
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
      {clipboard.confirmation}
    </Box>
  );
}
