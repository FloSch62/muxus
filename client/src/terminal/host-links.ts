import { isKeptTarget } from '@muxus/shared';
import type { TerminalTab } from '../state/tabs.js';

/**
 * Links that lead to the host a terminal runs on. A server started in a
 * terminal prints where it listens as the host sees it: `http://localhost:3000`,
 * `http://0.0.0.0:8001`. On a far host that address leads nowhere on this
 * computer until the port is forwarded here.
 */

const WEB_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * The address a forward reaches on the host for the name a link gives it, or
 * undefined for a link that leads elsewhere. `0.0.0.0` and `[::]` are what a
 * server prints that listens on every address: the loopback one is among them.
 */
export function hostTargetOf(hostname: string): string | undefined {
  const name = hostname.toLowerCase();
  if (name === 'localhost' || name.endsWith('.localhost')) return 'localhost';
  if (name === '127.0.0.1' || name === '0.0.0.0') return '127.0.0.1';
  if (name === '[::1]' || name === '[::]') return '::1';
  return undefined;
}

/** The port of the host itself a link leads to, when it names the host as one of the above. */
export function linkHostPort(link: URL): number | undefined {
  if (!WEB_PROTOCOLS.has(link.protocol) || hostTargetOf(link.hostname) === undefined) return undefined;
  return link.port ? Number(link.port) : link.protocol === 'https:' ? 443 : 80;
}

/**
 * The link as it opens on this computer once the host's port answers on
 * `localPort` here. A forward listens on this computer's IPv4 loopback, which
 * `localhost` and the names beneath it lead to; any other name for the host
 * becomes that address.
 */
export function linkThroughForward(link: URL, localPort: number): URL {
  const opened = new URL(link);
  opened.port = String(localPort);
  if (hostTargetOf(opened.hostname) !== 'localhost') opened.hostname = '127.0.0.1';
  return opened;
}

/**
 * The SSH connection that carries a forward for a link in a tab's terminal,
 * when the terminal is a shell on the host the connection reaches: an SSH
 * tab, or a terminal Rex or tmux keeps on an SSH host. In a container, a pod or a guest,
 * `localhost` is not that host, and on this computer nothing needs forwarding.
 */
export function linkConnectionOf(tab: Pick<TerminalTab, 'profile' | 'connId'> | undefined): string | undefined {
  const profile = tab?.profile;
  if (!tab?.connId || profile?.kind !== 'ssh') return undefined;
  const environment = profile.environment;
  return !environment || isKeptTarget(environment) ? tab.connId : undefined;
}
