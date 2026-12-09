import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionProfile } from '@muxus/shared';
import { apiFetch } from '../../../client/src/api/http.js';
import { useToastStore } from '../../../client/src/state/toast.js';
import {
  hostTargetOf,
  linkConnectionOf,
  linkHostPort,
  linkThroughForward,
} from '../../../client/src/terminal/host-links.js';
import { openTerminalWebLink } from '../../../client/src/terminal/web-links.js';

vi.mock('../../../client/src/api/http.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../client/src/api/http.js')>()),
  apiFetch: vi.fn(),
}));
const apiFetchMock = vi.mocked(apiFetch);

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** A click on a link, with Alt held unless told otherwise, and what became of it. */
function click(altKey = true) {
  const preventDefault = vi.fn();
  const event = {
    button: 0,
    altKey,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    preventDefault,
    stopPropagation: vi.fn(),
  } as unknown as MouseEvent;
  return { event, preventDefault };
}
const forwardAsked = (host: string, port: number) =>
  expect(apiFetchMock).toHaveBeenLastCalledWith(
    '/api/environments/ssh/conn-1/ports',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ host, port, samePort: true }) }),
  );

describe('a link that leads to the host its terminal runs on', () => {
  it('names the host as localhost, as its loopback address or as every address', () => {
    expect(hostTargetOf('localhost')).toBe('localhost');
    expect(hostTargetOf('docs.localhost')).toBe('localhost');
    expect(hostTargetOf('127.0.0.1')).toBe('127.0.0.1');
    // What a server prints that listens on every address.
    expect(hostTargetOf('0.0.0.0')).toBe('127.0.0.1');
    expect(hostTargetOf('[::1]')).toBe('::1');
    expect(hostTargetOf('[::]')).toBe('::1');
    for (const elsewhere of ['example.test', 'build-01', '10.0.0.7', '192.168.1.20', 'localhost.example.test', 'notlocalhost']) {
      expect(hostTargetOf(elsewhere), elsewhere).toBeUndefined();
    }
  });

  it('has the port the link names, or the one of its kind', () => {
    const port = (url: string) => linkHostPort(new URL(url));
    expect(port('http://0.0.0.0:8001')).toBe(8001);
    expect(port('http://localhost:3000/app')).toBe(3000);
    expect(port('http://127.0.0.1/')).toBe(80);
    expect(port('https://[::1]/')).toBe(443);
    expect(port('http://[::]:8080/')).toBe(8080);
    expect(port('https://example.test:8443/')).toBeUndefined();
    expect(port('ftp://localhost:21/')).toBeUndefined();
  });

  it('opens where the forward answers on this computer, with everything else of the link kept', () => {
    const through = (url: string, port: number) => linkThroughForward(new URL(url), port).toString();
    expect(through('http://0.0.0.0:8001', 8001)).toBe('http://127.0.0.1:8001/');
    expect(through('http://0.0.0.0:8001/guide/?q=a#install', 41234)).toBe('http://127.0.0.1:41234/guide/?q=a#install');
    expect(through('http://localhost:3000/app', 3000)).toBe('http://localhost:3000/app');
    // A name beneath localhost may be how the server tells its sites apart.
    expect(through('http://docs.localhost:3000/', 3001)).toBe('http://docs.localhost:3001/');
    expect(through('https://[::1]:8443/', 8443)).toBe('https://127.0.0.1:8443/');
    expect(through('http://localhost/', 50080)).toBe('http://localhost:50080/');
  });

  it('is forwarded over the connection of a shell on a far host only', () => {
    const tab = (profile: SessionProfile) => ({ profile, connId: 'conn-1' });
    expect(linkConnectionOf(tab({ kind: 'ssh', target: 'build-01' }))).toBe('conn-1');
    expect(
      linkConnectionOf(tab({ kind: 'ssh', target: 'build-01', environment: { kind: 'rex', session: 's', block: 'b' } })),
    ).toBe('conn-1');
    // In a container localhost is the container, not the host the connection reaches.
    expect(
      linkConnectionOf(
        tab({ kind: 'ssh', target: 'build-01', environment: { kind: 'container', runtime: 'docker', container: 'web' } }),
      ),
    ).toBeUndefined();
    // Not connected, or not any more.
    expect(linkConnectionOf({ profile: { kind: 'ssh', target: 'build-01' }, connId: undefined })).toBeUndefined();
    // On this computer the link leads where it says.
    expect(linkConnectionOf(tab({ kind: 'local' }))).toBeUndefined();
    expect(linkConnectionOf(tab({ kind: 'local', environment: { kind: 'rex', session: 's', block: 'b' } }))).toBeUndefined();
    expect(linkConnectionOf(undefined)).toBeUndefined();
  });
});

describe('clicking a link in a terminal on a far host', () => {
  const open = vi.fn();
  /** The window a browser opens within the click. */
  let view: { opener: unknown; location: { href: string } };

  beforeEach(() => {
    apiFetchMock.mockReset();
    open.mockReset();
    view = { opener: {}, location: { href: 'about:blank' } };
    open.mockImplementation((url: string) => (url === 'about:blank' ? view : null));
    vi.stubGlobal('window', { open });
    useToastStore.setState({ toast: null });
  });
  afterEach(() => vi.unstubAllGlobals());

  const far = () => 'conn-1';

  it('forwards the port a server on the host printed, and opens it where the forward answers', async () => {
    apiFetchMock.mockResolvedValueOnce({ forwardId: 'f1', localPort: 8001 });
    const { event, preventDefault } = click();
    openTerminalWebLink(event, 'http://0.0.0.0:8001', 'alt', undefined, far);
    // The window opens within the click, empty, and without a way back to this one.
    expect(open).toHaveBeenCalledExactlyOnceWith('about:blank', '_blank');
    expect(view.opener).toBeNull();
    expect(preventDefault).toHaveBeenCalledOnce();
    await settle();
    forwardAsked('127.0.0.1', 8001);
    expect(view.location.href).toBe('http://127.0.0.1:8001/');
    expect(open).toHaveBeenCalledOnce();
    expect(useToastStore.getState().toast).toBeNull();
  });

  it('follows the forward to another number when the host’s is taken here', async () => {
    apiFetchMock.mockResolvedValueOnce({ forwardId: 'f1', localPort: 41234 });
    openTerminalWebLink(click().event, 'http://localhost:5173/app?tab=2#top', 'alt', undefined, far);
    await settle();
    forwardAsked('localhost', 5173);
    expect(view.location.href).toBe('http://localhost:41234/app?tab=2#top');
  });

  it('hands the desktop app the whole link once the port answers, as it opens no empty window', async () => {
    open.mockImplementation(() => null);
    apiFetchMock.mockResolvedValueOnce({ forwardId: 'f1', localPort: 8001 });
    openTerminalWebLink(click().event, 'http://[::]:8001/docs/', 'alt', undefined, far);
    await settle();
    forwardAsked('::1', 8001);
    expect(open.mock.calls).toEqual([
      ['about:blank', '_blank'],
      ['http://127.0.0.1:8001/docs/', '_blank', 'noopener'],
    ]);
  });

  it('opens a link that leads elsewhere as it is, and forwards nothing', async () => {
    openTerminalWebLink(click().event, 'https://example.test:8443/a', 'alt', undefined, far);
    openTerminalWebLink(click().event, 'http://build-01:8001/', 'alt', undefined, far);
    await settle();
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(open.mock.calls).toEqual([
      ['https://example.test:8443/a', '_blank', 'noopener'],
      ['http://build-01:8001/', '_blank', 'noopener'],
    ]);
  });

  it('opens a link in a terminal on this computer, or in a container, as it is', async () => {
    openTerminalWebLink(click().event, 'http://0.0.0.0:8001', 'alt', undefined, () => undefined);
    openTerminalWebLink(click().event, 'http://localhost:3000/', 'alt');
    await settle();
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(open.mock.calls).toEqual([
      ['http://0.0.0.0:8001/', '_blank', 'noopener'],
      ['http://localhost:3000/', '_blank', 'noopener'],
    ]);
  });

  it('asks for the connection when the link is clicked, not before, and only for a link to the host', async () => {
    const connection = vi.fn(() => 'conn-1');
    openTerminalWebLink(click().event, 'https://example.test/', 'alt', undefined, connection);
    expect(connection).not.toHaveBeenCalled();
    // A click that is not the gesture for links is the terminal's.
    openTerminalWebLink(click(false).event, 'http://localhost:3000/', 'alt', undefined, connection);
    expect(connection).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledOnce();
    apiFetchMock.mockResolvedValueOnce({ forwardId: 'f1', localPort: 3000 });
    openTerminalWebLink(click().event, 'http://localhost:3000/', 'alt', undefined, connection);
    expect(connection).toHaveBeenCalledOnce();
    await settle();
  });

  it('says so when the port cannot be forwarded, and opens the link as it stands', async () => {
    apiFetchMock.mockRejectedValueOnce(new Error('Opening ports is not available with system OpenSSH.'));
    openTerminalWebLink(click().event, 'http://localhost:8001/', 'alt', undefined, far);
    await settle();
    expect(view.location.href).toBe('http://localhost:8001/');
    expect(useToastStore.getState().toast).toMatchObject({
      severity: 'warning',
      message: 'Port 8001 of the host could not be forwarded.',
    });
  });
});
