import type { RexSession, RexTerminal, RexWindow } from '@muxus/shared';
import {
  closeEndedRexTabs,
  newRexSession,
  rexAct,
  rexGivenName,
  rexTerminalName,
  rexTerminals,
  rexWindowName,
  rexWindowOf,
} from './rex-sessions.js';
import { confirmAction, promptForText, type ConfirmOptions } from './state/dialogs.js';
import type { EnvironmentHost } from './state/environments.js';
import { usePrefsStore } from './state/prefs.js';

/** What the sidebar and the panel ask before they change something on a Rex server. */

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * The question before something ends on a server, which a person who ends
 * sessions all day can turn off from the question itself. The setting that
 * brings it back is under Behavior.
 */
function confirmEndingOnServer(options: Pick<ConfirmOptions, 'title' | 'description' | 'confirmLabel'>): Promise<boolean> {
  if (!usePrefsStore.getState().confirmRexEnd) return Promise.resolve(true);
  return confirmAction({
    ...options,
    destructive: true,
    checkbox: {
      label: 'Don’t ask again',
      onChecked: () => usePrefsStore.getState().set({ confirmRexEnd: false }),
    },
  });
}

/** Ask for a name and start a session with one shell, attached in a new tab. */
export async function askNewRexSession(host: EnvironmentHost): Promise<void> {
  const where = host.profile ? `on ${host.label}` : 'on this computer';
  const name = await promptForText({
    title: 'New Rex session',
    description: `A shell ${where} that keeps running when the tab closes or the connection drops.`,
    label: 'Name',
    placeholder: 'Leave empty and Rex picks one',
    allowEmpty: true,
    confirmLabel: 'Start',
  });
  if (name === null) return;
  await newRexSession(host, name.trim() || undefined);
}

export async function askRenameRexSession(host: EnvironmentHost, session: RexSession): Promise<void> {
  const name = await promptForText({
    title: `Rename ${session.label}`,
    label: 'Name',
    initialValue: session.label,
    confirmLabel: 'Rename',
  });
  const trimmed = name?.trim();
  if (!trimmed || trimmed === session.label) return;
  await rexAct(host, { kind: 'rex', action: 'rename-session', session: session.id, name: trimmed });
}

/** Ask for a name; nothing when the question was dismissed or the name is the one it has. */
async function askName(title: string, given: string | undefined, description: string): Promise<string | undefined> {
  const name = await promptForText({
    title,
    description,
    label: 'Name',
    initialValue: given ?? '',
    // Without a name it is called after what runs in it again.
    allowEmpty: true,
    confirmLabel: 'Rename',
  });
  const trimmed = name?.trim();
  return trimmed === undefined || trimmed === (given ?? '') ? undefined : trimmed;
}

/** Name a window of a session, as `rex window rename` does. */
export async function askRenameRexWindow(host: EnvironmentHost, session: RexSession, window: RexWindow): Promise<void> {
  const name = await askName(
    `Rename ${rexWindowName(session, window)}`,
    window.named ? window.label : undefined,
    'Every client of the session shows the name. Leave it empty to take the name away.',
  );
  if (name === undefined) return;
  await rexAct(host, { kind: 'rex', action: 'rename-window', session: session.id, window: window.id, name });
}

/**
 * Name a terminal. One that has its window to itself is named through the
 * window, which is what Rex's own clients put on its tab; one that shares a
 * window, or already has a name of its own, gets the name itself.
 */
export async function askRenameRexTerminal(
  host: EnvironmentHost,
  session: RexSession,
  terminal: RexTerminal,
): Promise<void> {
  const window = rexWindowOf(session, terminal);
  const throughWindow = !!window && window.terminals.length === 1 && !terminal.named;
  const name = await askName(
    `Rename ${rexTerminalName(terminal, window)}`,
    rexGivenName(terminal, window),
    'Every client of the session shows the name. Leave it empty and the terminal is called after what runs in it.',
  );
  if (name === undefined) return;
  await rexAct(
    host,
    throughWindow
      ? { kind: 'rex', action: 'rename-window', session: session.id, window: window.id, name }
      : { kind: 'rex', action: 'rename-terminal', session: session.id, block: terminal.id, name },
  );
}

export async function askEndRexSession(host: EnvironmentHost, session: RexSession): Promise<void> {
  const count = rexTerminals(session).length;
  const confirmed = await confirmEndingOnServer({
    title: `End ${session.label}?`,
    description: `${count === 1 ? 'Its terminal closes' : `Its ${count} terminals close`} and the programs in ${count === 1 ? 'it' : 'them'} are ended, on the server and for every client. The tabs that show ${count === 1 ? 'it' : 'them'} close.`,
    confirmLabel: 'End session',
  });
  if (!confirmed) return;
  const ended = await rexAct(host, { kind: 'rex', action: 'end-session', session: session.id });
  if (ended) await closeEndedRexTabs(host, session);
}

export async function askCloseRexTerminal(
  host: EnvironmentHost,
  session: RexSession,
  terminal: RexTerminal,
): Promise<void> {
  const confirmed = await confirmEndingOnServer({
    title: `Close ${rexTerminalName(terminal, rexWindowOf(session, terminal))}?`,
    description: 'The terminal closes on the server and the program in it is ended.',
    confirmLabel: 'Close terminal',
  });
  if (!confirmed) return;
  const closed = await rexAct(host, {
    kind: 'rex',
    action: 'close-terminal',
    session: session.id,
    block: terminal.id,
  });
  if (closed) await closeEndedRexTabs(host, session, [terminal.id]);
}

export async function askCloseRexWindow(host: EnvironmentHost, session: RexSession, window: RexWindow): Promise<void> {
  const confirmed = await confirmEndingOnServer({
    title: `Close ${rexWindowName(session, window)}?`,
    description: `${plural(window.terminals.length, 'terminal')} close on the server and the programs in them are ended.`,
    confirmLabel: 'Close window',
  });
  if (!confirmed) return;
  const closed = await rexAct(host, { kind: 'rex', action: 'close-window', session: session.id, window: window.id });
  if (closed) {
    await closeEndedRexTabs(
      host,
      session,
      window.terminals.map((terminal) => terminal.id),
    );
  }
}
