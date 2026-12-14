import { openRemotePort } from '../api/environments.js';
import type { TerminalFileLinkActivation } from '../state/prefs.js';
import { showToast } from '../state/toast.js';
import { terminalLinkActivationMatches } from './file-link-activation.js';
import { hostTargetOf, linkHostPort, linkThroughForward } from './host-links.js';

const WEB_PROTOCOLS = new Set(['http:', 'https:']);

/** Use the same protocol check for hover, mouse capture and activation. */
export function terminalWebTarget(uri: string): URL | undefined {
  try {
    const url = new URL(uri);
    return WEB_PROTOCOLS.has(url.protocol) ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Send a window that was opened empty on to a link, or open the link where no window could be opened yet. */
function showIn(view: Window | null, url: string): void {
  if (view) view.location.href = url;
  else window.open(url, '_blank', 'noopener');
}

/**
 * Open a link to a port of a far host: forward the port over the terminal's
 * SSH connection, on the same number where that is free here, and open the
 * link where the forward answers. A forward to the same place is reused, and
 * all of them are listed with the other forwards and stop with the connection.
 */
async function openThroughForward(link: URL, port: number, target: string, connId: string): Promise<void> {
  // A browser opens a window only within the click, so it is opened empty now
  // and sent on once the port answers here. The page it ends up on is not
  // handed this window. The desktop app opens no empty window and gets the
  // whole link afterwards.
  const view = window.open('about:blank', '_blank');
  if (view) view.opener = null;
  try {
    const forward = await openRemotePort(connId, target, port, true);
    showIn(view, linkThroughForward(link, forward.localPort).toString());
  } catch (error) {
    // As it was before: the link as it stands, which leads somewhere when the
    // person forwards the port by other means.
    showToast(
      'warning',
      `Port ${port} of the host could not be forwarded.`,
      `${error instanceof Error ? error.message : String(error)} The link opens as it is.`,
    );
    showIn(view, link.toString());
  }
}

/**
 * Give Electron the complete URL in the initial window-open request. The
 * desktop main process intercepts that request and opens it in the system
 * browser; WebLinksAddon's default two-step about:blank flow is denied before
 * it can assign the real URL.
 *
 * `hostConnection` names the SSH connection of a terminal that is a shell on
 * a far host. A link that leads to that host itself, as `localhost` or as
 * `0.0.0.0`, has its port forwarded over it first.
 */
export function openTerminalWebLink(
  event: MouseEvent,
  uri: string,
  activation: TerminalFileLinkActivation | (() => TerminalFileLinkActivation) = 'direct',
  clearSelection?: () => void,
  hostConnection?: () => string | undefined,
): void {
  const currentActivation = typeof activation === 'function' ? activation() : activation;
  if (!terminalLinkActivationMatches(event, currentActivation)) return;

  const link = terminalWebTarget(uri);
  if (!link) return;

  event.preventDefault();
  event.stopPropagation();
  clearSelection?.();
  const port = linkHostPort(link);
  const target = hostTargetOf(link.hostname);
  const connId = port !== undefined && target !== undefined ? hostConnection?.() : undefined;
  if (port === undefined || target === undefined || !connId) {
    window.open(link.toString(), '_blank', 'noopener');
    return;
  }
  void openThroughForward(link, port, target, connId);
}
