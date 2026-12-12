import { create } from 'zustand';
import { LOCAL_FILES_CONNECTION, type SshProfile } from '@muxus/shared';
import { dialProfile } from '../api/dial.js';
import { windowDialHandlers } from '../dial-prompts.js';
import { holdConnection } from '../sftp-lease.js';

/** Whose files the file browser's second side shows. */
export interface FileSide {
  /** Tells sources apart, so each is shown where it was left. */
  key: string;
  label: string;
  status: 'connecting' | 'connected' | 'lost';
  /** The connection its files come from; kept while lost, to tell it from the next one. */
  connId?: string;
  /** Why it is not connected. */
  message?: string;
  /** How to connect to it again; absent where only its tab can. */
  profile?: SshProfile;
  /** The tab whose connection it shares, and whose next one it joins. */
  tabId?: string;
}

/** An open session, whose connection the second side shares. */
export type FileSideSession = Pick<FileSide, 'label' | 'profile' | 'tabId'> & { connId: string };

/** A host the second side connects to by itself. */
export interface FileSideHost {
  key: string;
  label: string;
  profile: SshProfile;
}

export const LOCAL_FILE_SIDE: FileSide = {
  key: LOCAL_FILES_CONNECTION,
  label: 'This computer',
  status: 'connected',
  connId: LOCAL_FILES_CONNECTION,
};

/**
 * The second side belongs to the window: it stays as it is while tabs are
 * switched, so files of one session can be copied to the next.
 */
export const useFileSideStore = create<{ side: FileSide }>()(() => ({ side: LOCAL_FILE_SIDE }));

/** Lets go of what the side shows now: its connection, or the attempt at one. */
let letGo: (() => void) | undefined;

/** Show `side` in place of the current one. */
function replaceSide(side: FileSide): void {
  letGo?.();
  letGo = undefined;
  useFileSideStore.setState({ side });
}

export function fileSideSessionKey(session: Pick<FileSideSession, 'connId' | 'tabId'>): string {
  return `session:${session.tabId ?? session.connId}`;
}

/** Show this computer's files, letting go of a host's. */
export function showLocalFileSide(): void {
  replaceSide(LOCAL_FILE_SIDE);
}

/** Show the files of an open session over its connection, which then outlasts its tab. */
export function showSessionFileSide(session: FileSideSession): void {
  const side: FileSide = { ...session, key: fileSideSessionKey(session), status: 'connected' };
  replaceSide(side);
  letGo = holdConnection(session.connId, () =>
    replaceSide({ ...side, status: 'lost', message: 'The connection was lost.' }),
  );
}

/** Connect to a host, asking for a sign-in where it is needed, and show its files. */
export async function showHostFileSide(host: FileSideHost & Pick<FileSide, 'tabId'>): Promise<void> {
  const abort = new AbortController();
  const connecting: FileSide = { ...host, status: 'connecting' };
  replaceSide(connecting);
  let close: (() => void) | undefined;
  let gone = false;
  letGo = () => {
    gone = true;
    abort.abort();
    close?.();
  };
  const lose = (message: string, connId?: string) => {
    if (!gone) replaceSide({ ...connecting, status: 'lost', message, ...(connId === undefined ? {} : { connId }) });
  };
  let declined = false;
  try {
    let connId: string | undefined;
    const prompts = windowDialHandlers(abort.signal);
    const dialed = await dialProfile(
      host.profile,
      {
        onAuthPrompt: async (request) => {
          const answer = await prompts.onAuthPrompt(request);
          declined = answer === null;
          return answer;
        },
        onHostKey: async (request) => {
          const accepted = await prompts.onHostKey(request);
          declined = !accepted;
          return accepted;
        },
        onClosed: (reason) => lose(reason ?? 'The connection was lost.', connId),
      },
      abort.signal,
    );
    connId = dialed.connId;
    close = () => dialed.close();
    if (gone) close();
    else useFileSideStore.setState({ side: { ...connecting, status: 'connected', connId } });
  } catch (error) {
    // Also takes back a question the failed attempt left open.
    lose(declined ? 'The sign-in was cancelled.' : error instanceof Error ? error.message : String(error));
  }
}

/** Connect to a lost side again. */
export function reconnectFileSide(): void {
  const { side } = useFileSideStore.getState();
  if (side.status !== 'lost' || !side.profile) return;
  const { key, label, profile, tabId } = side;
  void showHostFileSide({ key, label, profile, ...(tabId === undefined ? {} : { tabId }) });
}
