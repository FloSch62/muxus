import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { openRemotePort } from './api/environments.js';
import { confirmAction } from './state/dialogs.js';
import { usePrefsStore } from './state/prefs.js';
import { showToast } from './state/toast.js';

/**
 * Links a program in a Rex terminal asks to have opened where the person
 * sits: `rex open`, which a Rex terminal also sets as `$BROWSER`, so the
 * sign-in of a command-line tool on a far host ends up in the browser here.
 */

/** What the program that asked is told. */
export type RexOpenResult = { ok: true } | { ok: false; message: string };

export interface RexOpenContext {
  tabId: string;
  /** What the tab is called, for the question. */
  title: string;
  /** The terminal is on another host: `localhost` in a link means that host. */
  remote: boolean;
  /** The SSH connection the terminal is reached over, which carries forwarded ports. */
  connId?: string;
}

const WEB_PROTOCOLS = new Set(['http:', 'https:']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
/** Ports forwarded for one link at most. */
const MAX_LINK_PORTS = 3;
/** Links opened for one tab without a question, within {@link BURST_MS}. */
const BURST_LIMIT = 5;
const BURST_MS = 10_000;

/** The link as a browser takes it, or why Muxus does not open it. */
export function rexOpenableLink(url: string): { link: URL } | { refused: string } {
  let link: URL;
  try {
    link = new URL(url);
  } catch {
    return { refused: 'Muxus could not read the link.' };
  }
  if (link.protocol === 'file:') return { refused: 'Muxus opens web links, not files of the host.' };
  if (!WEB_PROTOCOLS.has(link.protocol)) {
    return { refused: `Muxus opens http and https links only, not ${link.protocol}//` };
  }
  if (link.username || link.password) return { refused: 'Muxus does not open links that carry a user name.' };
  return { link };
}

/** The port of the host itself a link leads to, when it names the host as localhost. */
function hostPort(link: URL): number | undefined {
  if (!WEB_PROTOCOLS.has(link.protocol) || !LOOPBACK_HOSTS.has(link.hostname)) return undefined;
  return link.port ? Number(link.port) : link.protocol === 'https:' ? 443 : 80;
}

/**
 * The ports of the host a link needs: its own when the link is to localhost,
 * and those it tells a page to send the browser back to, as a sign-in does
 * (`redirect_uri=http://localhost:8976/callback`). On a far host they have to
 * be forwarded to this computer, or the browser here finds nothing there.
 */
export function rexLinkHostPorts(link: URL): number[] {
  const ports = new Set<number>();
  const own = hostPort(link);
  if (own !== undefined) ports.add(own);
  for (const value of link.searchParams.values()) {
    if (!/^https?:\/\//i.test(value)) continue;
    try {
      const port = hostPort(new URL(value));
      if (port !== undefined) ports.add(port);
    } catch {
      // Not a link after all.
    }
  }
  return [...ports].slice(0, MAX_LINK_PORTS);
}

/**
 * Forward the host's ports a link needs, and return the link as it opens
 * here. A port that got another number on this computer changes the link when
 * it is the link's own. A port a page is to come back to cannot be changed
 * without breaking the sign-in, so that is said instead.
 */
async function forwardFor(link: URL, ports: readonly number[], context: RexOpenContext): Promise<URL | string> {
  if (ports.length === 0) return link;
  const own = hostPort(link);
  const opened = new URL(link);
  for (const port of ports) {
    // The link's own port is reached the way the link names the host; another one as localhost.
    const target = port === own ? link.hostname.replace(/^\[|\]$/g, '') : 'localhost';
    try {
      if (!context.connId) throw new Error('the tab is not connected');
      const forward = await openRemotePort(context.connId, target, port, true);
      if (forward.localPort === port) continue;
      if (port === own) opened.port = String(forward.localPort);
      else {
        showToast(
          'warning',
          `Port ${port} is taken on this computer.`,
          `The page may not find its way back to the program: the host's port ${port} answers on ${forward.localPort} here.`,
        );
      }
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      if (port === own) return `Muxus could not forward port ${port} of the host: ${why}`;
      showToast('warning', `Port ${port} of the host could not be forwarded.`, why);
    }
  }
  // The forward listens on this computer's IPv4 loopback.
  if (own !== undefined && opened.hostname === '[::1]') opened.hostname = '127.0.0.1';
  return opened;
}

/** Tabs with a question on screen: a program that asks again meanwhile is told to wait. */
const asking = new Set<string>();
/** When links were last opened for a tab without a question. */
const bursts = new Map<string, number[]>();

function burstAllows(tabId: string): boolean {
  const now = Date.now();
  const recent = (bursts.get(tabId) ?? []).filter((at) => now - at < BURST_MS);
  if (recent.length >= BURST_LIMIT) {
    bursts.set(tabId, recent);
    return false;
  }
  recent.push(now);
  bursts.set(tabId, recent);
  return true;
}

function question(link: URL, ports: readonly number[], context: RexOpenContext) {
  const forwarded =
    ports.length > 0
      ? ` ${ports.length === 1 ? `Port ${ports[0]}` : `Ports ${ports.join(' and ')}`} of the host ${ports.length === 1 ? 'is' : 'are'} forwarded to this computer for it.`
      : '';
  return (
    <>
      <Typography variant="body2" color="textSecondary">
        A program in {context.title} asks to open a page on <strong>{link.host}</strong> in your browser.{forwarded}
      </Typography>
      <Box
        sx={{
          mt: 1.5,
          p: 1,
          borderRadius: 1,
          bgcolor: 'action.hover',
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: 11.5,
          wordBreak: 'break-all',
          maxHeight: 120,
          overflowY: 'auto',
          userSelect: 'text',
        }}
      >
        {link.toString()}
      </Box>
    </>
  );
}

/**
 * Open a link a program asked for, as the setting says: after a question,
 * right away, or not at all. `answer` is called once with what the program is
 * told. A question does not keep the program waiting, as the server gives up
 * on it after seconds: it is told the link is with the person.
 */
export async function openRexLink(
  url: string,
  context: RexOpenContext,
  answer: (result: RexOpenResult) => void,
): Promise<void> {
  const checked = rexOpenableLink(url);
  if ('refused' in checked) return answer({ ok: false, message: checked.refused });
  const mode = usePrefsStore.getState().rexOpenLinks;
  if (mode === 'never') {
    return answer({ ok: false, message: 'Opening links for programs is turned off in the Muxus settings.' });
  }
  const ports = context.remote ? rexLinkHostPorts(checked.link) : [];
  if (mode === 'ask') {
    if (asking.has(context.tabId)) {
      return answer({ ok: false, message: 'Muxus is still asking about the link before this one.' });
    }
    asking.add(context.tabId);
    answer({ ok: true });
    let confirmed = false;
    try {
      confirmed = await confirmAction({
        title: 'Open this link?',
        description: question(checked.link, ports, context),
        confirmLabel: 'Open',
        checkbox: {
          label: 'Open links from Rex terminals without asking',
          onChecked: () => usePrefsStore.getState().set({ rexOpenLinks: 'open' }),
        },
      });
    } finally {
      asking.delete(context.tabId);
    }
    if (!confirmed) return;
    const link = await forwardFor(checked.link, ports, context);
    if (typeof link === 'string') showToast('error', link);
    else window.open(link.toString(), '_blank', 'noopener');
    return;
  }
  if (!burstAllows(context.tabId)) {
    return answer({ ok: false, message: 'Muxus opened several links for this terminal just now. Try again in a moment.' });
  }
  const link = await forwardFor(checked.link, ports, context);
  if (typeof link === 'string') return answer({ ok: false, message: link });
  window.open(link.toString(), '_blank', 'noopener');
  answer({ ok: true });
}
