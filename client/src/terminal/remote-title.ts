import type { IDisposable, Terminal } from '@xterm/xterm';
import { listedHostFor, type SshHostEntry } from '@muxus/shared';
import { addressTitle } from '../command-line-launch.js';
import { useRemoteTitleStore } from '../state/remote-titles.js';
import { useTabsStore, type TerminalTab } from '../state/tabs.js';
import { stripInvisibleCharacters } from './program-status.js';

/**
 * OSC 0 and OSC 2 set the window title, as shells do at every prompt and lab
 * console servers do with the node name when a client connects. A tab named
 * after the address it dials shows that title instead; `tabTitle` reads it.
 * Everything in it is untrusted remote output.
 */

/** Longest title kept, in characters: the tab shows far less, its tooltip the rest. */
export const MAX_REMOTE_TITLE_LENGTH = 256;
/**
 * Titles apply at most this often, the latest one, so the title a shell gives
 * a quick command is replaced before it shows.
 */
export const REMOTE_TITLE_INTERVAL_MS = 200;

/** A title as a tab shows it: controls as spaces, without invisible characters, trimmed and capped. */
export function remoteTitleText(data: string): string {
  // The payload can be megabytes long; only its start can show.
  const text = stripInvisibleCharacters(
    data.slice(0, MAX_REMOTE_TITLE_LENGTH * 4).replace(/\p{Cc}+/gu, ' '),
  ).trim();
  return Array.from(text).slice(0, MAX_REMOTE_TITLE_LENGTH).join('').trimEnd();
}

/**
 * Whether a tab takes the titles its remote program sets: an SSH or Telnet
 * session that no saved host names, still called after the address it dials.
 * Renaming the tab gives it a name of its own. `sshHosts` is undefined until
 * the host list loads, when an ssh_config alias cannot be told from an address.
 */
export function followsRemoteTitle(
  tab: TerminalTab,
  sshHosts: readonly Pick<SshHostEntry, 'aliases'>[] | undefined,
): boolean {
  const { profile } = tab;
  if (profile?.kind === 'telnet') return !profile.profileId && tab.title === addressTitle(profile);
  if (profile?.kind !== 'ssh' || profile.profileId || !sshHosts) return false;
  return !listedHostFor(sshHosts, profile.target) && tab.title === addressTitle(profile);
}

/** Show a title the session in a tab set, when the tab follows remote titles. */
export function applyRemoteTitle(
  tabId: string,
  title: string,
  sshHosts: readonly Pick<SshHostEntry, 'aliases'>[] | undefined,
): void {
  const tab = useTabsStore.getState().tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  // An empty title, or a tab that has a name of its own by now, shows the tab's own title.
  useRemoteTitleStore.getState().set(tabId, title && followsRemoteTitle(tab, sshHosts) ? title : undefined);
}

/**
 * Report the titles a program sets with OSC 0 or OSC 2, as `remoteTitleText`
 * shows them, at most every REMOTE_TITLE_INTERVAL_MS. OSC 1 names the icon only.
 */
export function attachRemoteTitle(
  term: Pick<Terminal, 'onTitleChange'>,
  onTitle: (title: string) => void,
): IDisposable {
  let latest = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listener = term.onTitleChange((data) => {
    latest = remoteTitleText(data);
    timer ??= setTimeout(() => {
      timer = undefined;
      onTitle(latest);
    }, REMOTE_TITLE_INTERVAL_MS);
  });
  return {
    dispose: () => {
      listener.dispose();
      clearTimeout(timer);
    },
  };
}
