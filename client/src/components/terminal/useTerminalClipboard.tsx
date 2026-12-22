import { useEffect, useRef, useState } from 'react';
import Divider from '@mui/material/Divider';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import CodeOutlinedIcon from '@mui/icons-material/CodeOutlined';
import CompareArrowsIcon from '@mui/icons-material/CompareArrows';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import ContentPasteIcon from '@mui/icons-material/ContentPaste';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import SearchIcon from '@mui/icons-material/Search';
import SelectAllIcon from '@mui/icons-material/SelectAll';
import type { Terminal } from '@xterm/xterm';
import type { PastePacing } from '@muxus/shared';
import { pastePacingFor } from '@muxus/shared';
import {
  clipboardHoldsOnlyImageHint,
  copyToClipboard,
  readClipboardContent,
  refreshClipboardImageHint,
} from '../../clipboard.js';
import { openCompare, terminalCompareText } from '../../compare-sources.js';
import { loadCompareDialog } from '../../lazy-features.js';
import { useChordLabel } from '../../keymap/hints.js';
import { IS_LINUX, IS_MAC } from '../../platform.js';
import { showToast } from '../../state/toast.js';
import { broadcastTerminalPaste, mirroredTabIds } from '../../state/multi-exec.js';
import { usePrefsStore } from '../../state/prefs.js';
import { useTabsStore, type SessionTab } from '../../state/tabs.js';
import { tabTitle } from '../../tab-titles.js';
import { saveTerminalOutput } from '../../terminal/save-output.js';
import { flagPasteCharacters, requiresPasteConfirmation } from '../../terminal/paste-safety.js';
import { terminalSelectionText } from '../../terminal/selection-text.js';
import { bufferText } from '../../terminal/buffer-text.js';
import { terminalMiddleClick, type TerminalMiddleClick } from '../../terminal/middle-click.js';
import {
  rightClickOwnedByProgram,
  rightClickTakenFromProgram,
  terminalRightClickIntent,
  xtermRightClickSelectsWord,
} from '../../terminal/right-click.js';
import {
  isCurrentTerminalImagePasteTarget,
  pasteTerminalClipboard,
  storeLocalTerminalClipboardImage,
  type TerminalClipboardPayload,
  TerminalClipboardPasteQueue,
  type TerminalImageLocation,
  uploadTerminalClipboardImage,
} from '../../terminal/clipboard-paste.js';
import { PasteConfirmDialog } from '../PasteConfirmDialog.js';
import { ChordHint } from '../ChordHint.js';
import { SplitMenuItems } from '../SplitMenuItems.js';
import { NestedMenu } from '../NestedMenu.js';
import { SpecialKeyMenuItem } from '../TerminalMenu.js';
import { useTerminalFileDrop } from '../TerminalFileDrop.js';
import type { TerminalDisplay } from './useTerminalDisplay.js';
import type { SessionPasteOptions } from './terminal-input.js';

interface PendingPaste {
  text: string;
  broadcast: boolean;
  /** This terminal's pacing; the preview can change the line delay. */
  pacing: PastePacing;
  /** Other terminals the paste is mirrored into. */
  mirrored: number;
  resolve: () => void;
}

export type TerminalClipboard = ReturnType<typeof useTerminalClipboard>;

export function useTerminalClipboard(
  tab: SessionTab,
  display: TerminalDisplay,
  setSearchOpen: (open: boolean) => void,
) {
  const { termRef, wsRef, currentPastePacing } = display;
  const currentTab = () => useTabsStore.getState().tabs.find((entry) => entry.id === tab.id);
  const terminalInputReadyRef = useRef(false);
  /** xterm's native default is enabled on macOS and disabled elsewhere. */
  const rightClickSelectsWordDefaultRef = useRef(false);
  /** The right click being handled was kept from the program to paste a picture. */
  const rightClickTakenRef = useRef(false);
  /** True from a middle button's release until the paste Linux makes of it has arrived. */
  const selectionPasteRef = useRef(false);
  const clipboardPasteQueueRef = useRef<TerminalClipboardPasteQueue | null>(null);
  const clipboardPasteQueue = (clipboardPasteQueueRef.current ??= new TerminalClipboardPasteQueue());
  const pendingPasteResolverRef = useRef<(() => void) | null>(null);
  /** Pastes into the live session; set while the terminal is mounted. */
  const sessionPasteRef = useRef<((text: string, options?: SessionPasteOptions) => boolean) | null>(
    null,
  );
  const [pendingPaste, setPendingPaste] = useState<PendingPaste | null>(null);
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
  // The menu names the keys as they are bound now, like every other menu.
  const copyChord = useChordLabel('terminal.copy');
  const pasteChord = useChordLabel('terminal.paste');
  const selectAllChord = useChordLabel('terminal.select-all');
  const findChord = useChordLabel('terminal.find');
  const clearChord = useChordLabel('terminal.clear');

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

  const pasteFromClipboard = (
    capture: (signal: AbortSignal) => Promise<TerminalClipboardPayload> = () =>
      readClipboardContent(),
  ) => {
    const operation = clipboardPasteQueue.enqueue(capture, (clipboard, signal) => {
      let stored: TerminalImageLocation | undefined;
      return pasteTerminalClipboard(clipboard, {
        uploadImage: async (png) => {
          const current = currentTab();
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
          const current = currentTab();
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

  const closeCtxMenu = () => {
    setCtxMenu(null);
    termRef.current?.focus();
  };

  const mouse = {
    onMouseDownCapture(event: React.MouseEvent) {
      if (event.button !== 2) return;
      takeRightClickForImage(event);
      // Firefox runs xterm's right-click handler on mousedown.
      prepareRightClick(event);
    },
    onPointerEnter: noteClipboardBeforeRightClick,
    onPointerMove: noteClipboardBeforeRightClick,
    onContextMenuCapture: prepareRightClick,
    onContextMenu,
    onMouseUpCapture(event: React.MouseEvent) {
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
    },
    onAuxClick(event: React.MouseEvent) {
      if (middleClick(event) === 'paste') pasteFromClipboard();
    },
  };

  const menu = (
    <NestedMenu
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
        <ChordHint chord={selectAllChord} />
      </MenuItem>
      <MenuItem
        onClick={() => {
          closeCtxMenu();
          useTabsStore.getState().requestSearch();
        }}
      >
        <ListItemIcon>
          <SearchIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText>Find</ListItemText>
        <ChordHint chord={findChord} />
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
    </NestedMenu>
  );

  const confirmation = pendingPaste !== null ? (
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
  ) : null;

  return {
    fileDrop, mouse, menu, confirmation, pasteFromClipboard, sessionPasteRef,
    rightClickSelectsWordDefaultRef, selectionPasteRef, terminalInputReadyRef,
  };
}
