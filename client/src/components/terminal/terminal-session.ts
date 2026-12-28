import type { QueryClient } from '@tanstack/react-query';
import type { CarriedLogging, TerminalServerMessage } from '@muxus/shared';
import { isKeptTarget, wslWindowsPath } from '@muxus/shared';
import { closeTerminalWebSocket, wsProtocols, wsUrl } from '../../api/http.js';
import { WSL_DISTRIBUTIONS_KEY } from '../../api/queries.js';
import { diagnoseConnection } from '../../api/diagnostics.js';
import { IS_MAC } from '../../platform.js';
import { requestCloseTabs } from '../../session-actions.js';
import { openRexLink } from '../../rex-open.js';
import { rexTabAttached, rexTabNews } from '../../rex-sessions.js';
import { showToast } from '../../state/toast.js';
import { markPasteStopNoted, pasteStoppedNotice, setPasteProgress } from '../../state/paste-progress.js';
import { sshKeepalivePrefField, usePrefsStore } from '../../state/prefs.js';
import { useTabsStore, type SessionTab } from '../../state/tabs.js';
import { takesProgramTitle, tabTitle } from '../../tab-titles.js';
import { attachCommandTracker, attachCwdTracker } from '../../terminal/shell-integration.js';
import { attachProgramStatus } from '../../terminal/program-status.js';
import { attachProgramTitle, nameFromTitle } from '../../terminal/program-title.js';
import { useProgramStatusStore } from '../../state/program-status.js';
import { muteTerminalReplies } from '../../terminal/rex-replies.js';
import { themeColors } from '../../terminal/terminal-colors.js';
import { formatSshSessionSummary } from '../../terminal/ssh-session-summary.js';
import { DIAGNOSIS_PROGRESS, formatConnectionDiagnostics } from '../../terminal/connection-diagnostics.js';
import {
  altClickMovesCursorForFileLinkActivation,
  terminalFileLinkActivationForPlatform,
} from '../../terminal/file-link-activation.js';
import { linkConnectionOf } from '../../terminal/host-links.js';
import { attachTerminalLinks } from '../../terminal/links.js';
import { attachRecoveryLinks } from '../../terminal/recovery-links.js';
import type { AuthPromptRequest } from '../AuthPromptDialog.js';
import type { HostKeyRequest } from '../HostKeyDialog.js';
import {
  AUTO_RECONNECT_STABLE_MS,
  autoReconnectDelayMs,
  autoReconnectNotice,
  canDiagnoseConnection,
  closesTabOnExit,
  CONNECTION_INTERRUPTION_GRACE_MS,
  connectionFailureReason,
  ENDED_SESSION_ROOM,
  endedSessionLine,
  isDiagnoseKey,
  reattachCommand,
  reconnectPrompt,
  sessionEndHeading,
  rendererReattachDelayMs,
  shouldDelayConnectionLost,
  shouldWaitForTerminalOutput,
  terminalNotice,
  terminalText,
  type TerminalExitMessage,
} from '../../connection-recovery.js';
import { fetchTerminalSnapshot, TERMINAL_HISTORY_DIVIDER } from '../../terminal/scrollback-snapshots.js';
import { completeTabTransfer } from '../../tab-transfer.js';
import { tabUpdates } from './tab-updates.js';
import type { TerminalDisplay } from './useTerminalDisplay.js';
import type { TerminalClipboard } from './useTerminalClipboard.js';
import { attachTerminalInput } from './terminal-input.js';
import { attachSnapshotWriter } from './snapshot-writer.js';
import { openLinkedTerminalFile } from './open-linked-file.js';

/**
 * Mouse and focus reports and the Kitty keyboard off. A program that was cut
 * off leaves them on, and the next move of the mouse would count as a key.
 */
const PLAIN_INPUT = '\x1b[?1003l\x1b[?1004l\x1b[=0u';

interface TerminalSessionOptions {
  tab: SessionTab;
  mounted: ReturnType<TerminalDisplay['mount']>;
  display: TerminalDisplay;
  clipboard: TerminalClipboard;
  shouldConnect: boolean;
  queryClient: QueryClient;
  titleRef: React.RefObject<string>;
  autoReconnectAttemptsRef: React.RefObject<number>;
  carryBufferRef: React.RefObject<string | null>;
  snapshotFetchedRef: React.RefObject<boolean>;
  announceLogFileRef: React.RefObject<boolean>;
  loggingRef: React.RefObject<CarriedLogging | undefined>;
  setAuthPrompt: (prompt: AuthPromptRequest | null) => void;
  setHostKey: (prompt: HostKeyRequest | null) => void;
  cancelLoginSequence: () => boolean;
}

/** One terminal lifetime can include several renderer sockets after a temporary disconnect. */
export function runTerminalSession({
  tab,
  mounted,
  display,
  clipboard,
  shouldConnect,
  queryClient,
  titleRef,
  autoReconnectAttemptsRef,
  carryBufferRef,
  snapshotFetchedRef,
  announceLogFileRef,
  loggingRef,
  setAuthPrompt,
  setHostKey,
  cancelLoginSequence,
}: TerminalSessionOptions) {
  const { term, serialize } = mounted;
  const { wsRef, rexColorsRef, sshHostsRef } = display;
  const { terminalInputReadyRef } = clipboard;
  const { notifyOutput } = useTabsStore.getState();
  const updates = tabUpdates(tab.id);
  const currentTab = () => useTabsStore.getState().tabs.find((entry) => entry.id === tab.id);
  const unattended = tab.reconnectRequest === 0 ? tab.restored === true : tab.reconnectUnattended === true;
  // Left by the wait after a drop. Any other connection starts by the stored settings.
  const carriedLogging = loggingRef.current;
  loggingRef.current = undefined;
  let logging = carriedLogging;
  // Where the shell starts. After a drop that is where it was, which a
  // tmux/screen reattach brings back by itself; otherwise where the terminal
  // is that this one was split from.
  const startCwd = tab.reconnectMode
    ? undefined
    : ((tab.profile.kind === 'ssh' && tab.reconnectRequest > 0 ? tab.terminalCwd : undefined) ?? tab.startFolder);
  const encoder = new TextEncoder();
  let ready = false;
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
  let receivedTerminalOutput = false;
  let waitingForTerminalOutput = false;
  let transportSuspect = false;
  let transientStatusVisible = false;
  /** Ctrl+C ended the attempt to connect, or the wait before the next one. */
  let cancelled = false;
  const clearTransientStatus = () => {
    if (!transientStatusVisible) return;
    transientStatusVisible = false;
    term.write('\r\x1b[2K');
  };

  /** The line that says what a key does while there is no session. */
  const writeReconnectLine = (line: string) => {
    term.write(PLAIN_INPUT + endedSessionLine(line, '1;36', term.cols));
  };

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
    const profile = currentTab()?.profile;
    if (profile?.kind !== 'ssh' && profile?.kind !== 'telnet') return;
    if (autoReconnectTimer !== undefined) {
      clearTimeout(autoReconnectTimer);
      autoReconnectTimer = undefined;
      autoReconnectAttemptsRef.current = Math.max(0, autoReconnectAttemptsRef.current - 1);
    }
    const controller = new AbortController();
    diagnosis = controller;
    // The report is long: it takes the place of what a program left below.
    term.write(`\r\n\x1b[J${DIAGNOSIS_PROGRESS}`);
    const settle = (text: string) => {
      if (disposed || controller.signal.aborted) return;
      diagnosis = undefined;
      term.write(`\r\x1b[2K${text}`);
      writeReconnectLine(reconnectPrompt(true));
    };
    diagnoseConnection(profile, controller.signal).then(
      (report) => settle(formatConnectionDiagnostics(report)),
      (err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        settle(`\x1b[31m[diagnostics failed: ${terminalNotice(message)}]\x1b[0m\r\n`);
      },
    );
  };

  const closeSocket = () => {
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      closeTerminalWebSocket(ws);
    }
    terminalInputReadyRef.current = false;
    wsRef.current = null;
  };

  /**
   * Ctrl+C while the terminal connects, as in ssh. Pressed again it does
   * nothing: a key held a moment longer must not connect once more.
   */
  const cancelConnecting = (): boolean => {
    // A session that is on its way from another window is running: the key is for it.
    if (tab.profile.kind === 'local' || pendingTransferId) return false;
    if (autoReconnectTimer !== undefined) {
      clearTimeout(autoReconnectTimer);
      autoReconnectTimer = undefined;
    } else {
      if (ready || !ws || currentTab()?.status === 'closed') return cancelled;
      closeSocket();
      if (rendererReattachTimer !== undefined) clearTimeout(rendererReattachTimer);
      setAuthPrompt(null);
      setHostKey(null);
      diagnosable = canDiagnoseConnection(tab.profile.kind, 'failed');
      updates.apply({
        status: 'closed',
        connId: undefined,
        terminalId: undefined,
        logFilePath: undefined,
        failureReason: 'The connection attempt was cancelled.',
        disconnectReason: 'failed',
        loginSequence: undefined,
      });
    }
    cancelled = true;
    autoReconnectAttemptsRef.current = 0;
    // What was being tried stays on screen above the note.
    if (transientStatusVisible) term.write('\r\n');
    transientStatusVisible = false;
    term.write(endedSessionLine('Cancelled.', '90', term.cols));
    writeReconnectLine(reconnectPrompt(diagnosable));
    return true;
  };

  const handleEndedSessionInput = (data: string) => {
    if (diagnosable && isDiagnoseKey(data)) {
      diagnoseFromTerminalInput();
      return;
    }
    reconnectFromTerminalInput();
  };

  // Measure after queued output so notices always start on their own line.
  const writeNotice = (notice: string) => {
    term.write('', () => {
      term.write(`${term.buffer.active.cursorX === 0 ? '' : '\r\n'}${notice}`);
    });
  };
  const input = attachTerminalInput({
    tabId: tab.id, term, serialize, display, clipboard, isReady: () => ready,
    isStarting: () => !!ws && ws !== wsRef.current && ws.readyState <= WebSocket.OPEN,
    reconnect: reconnectFromTerminalInput, announceLogFileRef, cancelLoginSequence,
  });
  const { sendInput } = input;
  const commandTracker = attachCommandTracker(term);
  const programStatus = attachProgramStatus(term, {
    enabled: () => usePrefsStore.getState().showProgramStatus,
    reply: (data) => {
      sendInput(data);
    },
    update: (change) => useProgramStatusStore.getState().update(tab.id, change),
  });
  const showProgramTitle = (programTitle: string | undefined) => {
    const current = currentTab();
    if (current && current.programTitle !== programTitle) updates.apply({ programTitle });
  };
  const programTitles = attachProgramTitle(term, (title) => {
    const current = currentTab();
    const kind = current?.profile?.kind;
    if (!current || (kind !== 'ssh' && kind !== 'telnet')) return;
    if (!takesProgramTitle(current, sshHostsRef.current)) return;
    const name = nameFromTitle(kind, title);
    if (name !== undefined) showProgramTitle(name || undefined);
  });
  // The folder the terminal is in, as its shell reports it or its server tells it.
  const followCwd = (reported: string) => {
    const current = currentTab();
    // This computer's files are known by their Windows paths, those in WSL too.
    const terminalCwd =
      current?.wsl && reported.startsWith('/')
        ? wslWindowsPath(reported, current.wsl.distribution)
        : reported;
    if (current?.terminalCwd !== terminalCwd) updates.apply({ terminalCwd });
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
  const recoveryLinks = attachRecoveryLinks(term, () => currentTab()?.status === 'closed', {
    reconnect: reconnectFromTerminalInput,
    diagnose: diagnoseFromTerminalInput,
  });

  const snapshots = attachSnapshotWriter(tab.id, term, serialize);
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
      writeReconnectLine(`Automatic reconnect disabled. ${reconnectPrompt(diagnosable)}`);
    }
  });

  /** `replayed` settles once what the tab showed before is in the terminal. */
  const openSocket = (attachTerminalId?: string, replayed?: Promise<void>) => {
    const socket = new WebSocket(wsUrl('/ws/terminal'), wsProtocols());
    const attachingExistingSession = !!attachTerminalId;
    let socketFailed = false;
    /** A tmux/screen reattach held back until the host's login sequence is done. */
    let pendingReattach: string | undefined;
    /** What the far end called itself is from this very session. */
    let programTitleCurrent = attachingExistingSession;
    if (!attachingExistingSession) {
      updates.apply({ loginSequence: undefined, pasteStopNoted: undefined });
      // A new shell: what programs reported in the old one no longer applies.
      programStatus.reset();
    }
    diagnosable = false;
    ws = socket;
    // The socket is the terminal's own once it has asked for a session: a size
    // or a title sent ahead of that would be taken for the request.
    wsRef.current = null;
    rexColorsRef.current = false;
    // What a server said of the size, and what it was asked, held for the socket before.
    display.resetSize();
    socket.binaryType = 'arraybuffer';
    socket.onopen = async () => {
      // The server starts nothing before it is asked to.
      await Promise.all([replayed, mounted.measured]);
      if (disposed || socket.readyState !== WebSocket.OPEN) return;
      wsRef.current = socket;
      // The pane is usually laid out by the time the socket opens, even when
      // it was not when the terminal mounted. Measure now so the remote PTY
      // starts at the size on screen instead of being resized a beat later.
      mounted.ensureFitted();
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
              // Set by the shell's startup, not typed in.
              cwd: startCwd,
              // Back by itself, with its workspace or after a drop: a Rex
              // terminal is then attached to as it is, and nothing is started.
              ...(unattended ? { unattended: true } : {}),
              logging: carriedLogging,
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
        snapshots.output();
        if (waitingForTerminalOutput) {
          waitingForTerminalOutput = false;
          if (!transportSuspect) {
            updates.apply({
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
          updates.announce({ terminalId: ctl.terminalId });
          break;
        case 'transfer-ready':
          input.transferReady();
          break;
        case 'status': {
          if (!ready && !transportSuspect) {
            updates.apply({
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
            term.write(`\x1b[90m${terminalText(ctl.message)}\x1b[0m\r\n`);
          }
          break;
        }
        case 'connection-health':
          transportSuspect = ctl.state === 'suspect';
          if (transportSuspect) {
            updates.apply({
              status: 'interrupted',
              failureReason: 'The SSH transport is not responding.',
              disconnectReason: undefined,
            });
          } else if (ready) {
            updates.apply({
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
            destination: ctl.destination,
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
            currentTab()
              ?.freshTransport === tab.freshTransport;
          updates.apply({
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
            const started = currentTab();
            // Until its shell reports a folder; some never do. A terminal a
            // server keeps is wherever it was left, which its server tells.
            const kept = tab.profile.kind === 'local' && isKeptTarget(tab.profile.environment);
            if (!started?.terminalCwd && !kept) {
              updates.apply({ terminalCwd: wslWindowsPath(ctl.wsl.cwd, ctl.wsl.distribution) });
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
          const current = currentTab();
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
          input.flushPendingInput();
          break;
        }
        case 'login-sequence': {
          const wasRunning = !!currentTab()?.loginSequence;
          if (ctl.state === 'running') {
            updates.apply({
              loginSequence: { step: ctl.step, steps: ctl.steps, detail: ctl.detail },
            });
            break;
          }
          updates.apply({ loginSequence: undefined });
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
          writeNotice(notice);
          break;
        }
        case 'logging-state':
          logging = {
            enabled: ctl.enabled,
            paused: ctl.paused,
            captureInput: ctl.captureInput,
            logFilePath: ctl.filePath,
          };
          updates.announce({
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
        case 'terminal-size':
          display.applyServerSize(term, ctl.cols, ctl.rows);
          break;
        case 'rex-open': {
          const { id } = ctl;
          const current = currentTab();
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
          if (ctl.state !== 'running') input.finishPaste();
          setPasteProgress(
            tab.id,
            ctl.state === 'running'
              ? { line: ctl.line, lines: ctl.lines, sent: ctl.sent, total: ctl.total }
              : undefined,
          );
          // Noted once, also when no window was attached at the stop: a returning one is sent it again.
          if (ctl.state === 'stopped' && markPasteStopNoted(tab.id, ctl.stopId)) {
            writeNotice(pasteStoppedNotice(ctl.message));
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
      input.finishPaste();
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
          updates.apply({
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
        const ending = `[${sessionEndHeading(tab.profile.kind, reasonKind, ready)}: ${terminalNotice(reason)}]`;
        const color = reasonKind === 'completed' ? '33' : '31';
        term.write(ENDED_SESSION_ROOM + endedSessionLine(ending, color, term.cols));
        diagnosable = canDiagnoseConnection(tab.profile.kind, reasonKind);
        loggingRef.current = redialDelay === undefined ? undefined : logging;
        if (redialDelay === undefined) {
          writeReconnectLine(reconnectPrompt(diagnosable, tab.profile.kind));
        } else {
          autoReconnectAttemptsRef.current += 1;
          writeReconnectLine(autoReconnectNotice(redialDelay, autoReconnectAttemptsRef.current, diagnosable));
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
        updates.apply({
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
            pinned: !!currentTab()?.pinned,
            exit: exitMessage,
          })
        ) {
          void requestCloseTabs([tab.id], { unattended: true });
        }
      };

      if (!shouldDelayConnectionLost(exitMessage, ready)) {
        showFinalState();
        return;
      }

      // Reconnected by itself or by hand during the wait, the session goes on
      // as it was left, a pause above all.
      loggingRef.current = logging;
      updates.apply({
        status: 'interrupted',
        connId: undefined,
        terminalId: undefined,
        logFilePath: undefined,
        failureReason: reason,
        disconnectReason: reasonKind,
        loginSequence: undefined,
      });
      interruptionTimer = setTimeout(() => {
        const current = currentTab();
        if (current?.status !== 'interrupted') return;
        showFinalState();
      }, CONNECTION_INTERRUPTION_GRACE_MS);
    };
  };

  // Replay what this tab showed before — buffer carried over a reconnect,
  // or the stored snapshot on the first mount of a restored tab — and only
  // then let the new session write, so its output lands below the divider.
  const replay = (history: string | null) => {
    if (!history) return;
    term.write(history);
    term.write(TERMINAL_HISTORY_DIVIDER);
  };
  const boot = async () => {
    const carried = carryBufferRef.current;
    carryBufferRef.current = null;
    const fetching =
      carried === null &&
      tab.restored &&
      !snapshotFetchedRef.current &&
      usePrefsStore.getState().restoreScrollback;
    if (!fetching) replay(carried);
    const replayed = fetching
      ? fetchTerminalSnapshot(tab.id).then((history) => {
          // A torn-down run must not latch the ref: the replacement effect run
          // repeats the fetch instead of silently restoring nothing.
          if (disposed) return;
          snapshotFetchedRef.current = true;
          replay(history);
        })
      : undefined;
    if (shouldConnect) {
      openSocket(pendingTransferId ? terminalId : undefined, replayed);
      return;
    }
    await replayed;
    if (disposed) return;
    term.write('\x1b[90m[restored session]\x1b[0m\r\n');
    writeReconnectLine('Press any key to reconnect');
  };
  void boot();

  const stopInput = input.listen(!!mutedReplies, handleEndedSessionInput, cancelConnecting);
  return () => {
    disposed = true;
    updates.dispose();
    input.dispose();
    carryBufferRef.current = snapshots.dispose();
    unsubscribePreferences();
    stopInput();
    mutedReplies?.dispose();
    commandTracker.dispose();
    programStatus.dispose();
    programTitles.dispose();
    cwdTracker?.dispose();
    links.dispose();
    recoveryLinks.dispose();
    if (interruptionTimer !== undefined) clearTimeout(interruptionTimer);
    if (rendererReattachTimer !== undefined) clearTimeout(rendererReattachTimer);
    if (rendererStableTimer !== undefined) clearTimeout(rendererStableTimer);
    if (autoReconnectTimer !== undefined) clearTimeout(autoReconnectTimer);
    diagnosis?.abort();
    closeSocket();
    setPasteProgress(tab.id, undefined);
  };
}
