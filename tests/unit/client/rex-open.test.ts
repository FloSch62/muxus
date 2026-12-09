import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../../../client/src/api/http.js';
import { openRexLink, rexLinkHostPorts, rexOpenableLink, type RexOpenResult } from '../../../client/src/rex-open.js';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { useToastStore } from '../../../client/src/state/toast.js';

vi.mock('../../../client/src/api/http.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../client/src/api/http.js')>()),
  apiFetch: vi.fn(),
}));
const apiFetchMock = vi.mocked(apiFetch);

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const open = vi.fn();
let tab = 0;
/** A tab of its own for every test: what one tab was asked lately counts against it. */
const local = () => ({ tabId: `tab-${++tab}`, title: 'work', remote: false });
const remote = () => ({ tabId: `tab-${++tab}`, title: 'work · build-01', remote: true, connId: 'conn-1' });
const question = () => {
  const head = useDialogStore.getState().queue[0];
  if (head?.kind !== 'confirm') throw new Error('expected a question');
  return head;
};

beforeEach(() => {
  open.mockReset();
  apiFetchMock.mockReset();
  vi.stubGlobal('window', { open });
  useDialogStore.setState({ queue: [] });
  useToastStore.setState({ toast: null });
  usePrefsStore.setState({ rexOpenLinks: 'ask' });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a link a program asks for', () => {
  it('is one a browser opens, or is refused with the reason', () => {
    expect(rexOpenableLink('https://example.test/a?b=c#d')).toMatchObject({ link: expect.any(URL) });
    expect(rexOpenableLink('http://localhost:3000/')).toMatchObject({ link: expect.any(URL) });
    expect(rexOpenableLink('file:///etc/passwd')).toEqual({ refused: 'Muxus opens web links, not files of the host.' });
    expect(rexOpenableLink('javascript:alert(1)')).toEqual({ refused: 'Muxus opens http and https links only, not javascript://' });
    expect(rexOpenableLink('vscode://file/etc/hosts')).toMatchObject({ refused: expect.stringContaining('vscode:') });
    expect(rexOpenableLink('not a link')).toEqual({ refused: 'Muxus could not read the link.' });
    expect(rexOpenableLink('https://admin:secret@example.test/')).toEqual({
      refused: 'Muxus does not open links that carry a user name.',
    });
  });

  it('names the ports of the host it needs: its own, and where a sign-in comes back to', () => {
    const ports = (url: string) => rexLinkHostPorts(new URL(url));
    expect(ports('https://example.test/')).toEqual([]);
    expect(ports('http://localhost:3000/app')).toEqual([3000]);
    expect(ports('http://127.0.0.1/')).toEqual([80]);
    expect(ports('https://[::1]/')).toEqual([443]);
    expect(ports('http://0.0.0.0:8001')).toEqual([8001]);
    expect(
      ports('https://auth.example.test/authorize?client_id=x&redirect_uri=http%3A%2F%2Flocalhost%3A8976%2Fcallback&state=1'),
    ).toEqual([8976]);
    expect(ports('http://localhost:5173/?next=http://127.0.0.1:9000/done')).toEqual([5173, 9000]);
    // A page somewhere else, and text that is no link, need nothing here.
    expect(ports('https://auth.example.test/authorize?redirect_uri=https%3A%2F%2Fapp.example.test%2Fcb&q=localhost:1')).toEqual([]);
  });
});

describe('opening it', () => {
  it('asks first by default, without keeping the program waiting for the person', async () => {
    const answers: RexOpenResult[] = [];
    const asked = openRexLink('https://example.test/device?code=ABCD', local(), (result) => answers.push(result));
    await settle();
    // The server gives up on a program's request after seconds: it hears that the link is with the person.
    expect(answers).toEqual([{ ok: true }]);
    expect(open).not.toHaveBeenCalled();
    expect(question()).toMatchObject({ title: 'Open this link?', confirmLabel: 'Open' });
    useDialogStore.getState().resolveHead(true);
    await asked;
    expect(open).toHaveBeenCalledWith('https://example.test/device?code=ABCD', '_blank', 'noopener');
    expect(answers).toHaveLength(1);
    expect(usePrefsStore.getState().rexOpenLinks).toBe('ask');
  });

  it('opens nothing when the person declines', async () => {
    const asked = openRexLink('https://example.test/', local(), () => undefined);
    await settle();
    useDialogStore.getState().resolveHead(false);
    await asked;
    expect(open).not.toHaveBeenCalled();
  });

  it('asks about one link of a tab at a time', async () => {
    const context = local();
    const answers: RexOpenResult[] = [];
    const first = openRexLink('https://example.test/1', context, () => undefined);
    await settle();
    await openRexLink('https://example.test/2', context, (result) => answers.push(result));
    expect(answers).toEqual([{ ok: false, message: 'Muxus is still asking about the link before this one.' }]);
    expect(useDialogStore.getState().queue).toHaveLength(1);
    useDialogStore.getState().resolveHead(false);
    await first;
    // The question is over: the next link is asked about again.
    const next = openRexLink('https://example.test/3', context, () => undefined);
    await settle();
    expect(useDialogStore.getState().queue).toHaveLength(1);
    useDialogStore.getState().resolveHead(false);
    await next;
  });

  it('stops asking once the box is ticked', async () => {
    const asked = openRexLink('https://example.test/', local(), () => undefined);
    await settle();
    question().checkbox?.onChecked();
    useDialogStore.getState().resolveHead(true);
    await asked;
    expect(usePrefsStore.getState().rexOpenLinks).toBe('open');

    const answers: RexOpenResult[] = [];
    await openRexLink('https://example.test/next', local(), (result) => answers.push(result));
    expect(useDialogStore.getState().queue).toHaveLength(0);
    expect(open).toHaveBeenLastCalledWith('https://example.test/next', '_blank', 'noopener');
    expect(answers).toEqual([{ ok: true }]);
  });

  it('tells the program when links are turned off, or the link is none a browser opens', async () => {
    const answers: RexOpenResult[] = [];
    usePrefsStore.setState({ rexOpenLinks: 'never' });
    await openRexLink('https://example.test/', local(), (result) => answers.push(result));
    usePrefsStore.setState({ rexOpenLinks: 'open' });
    await openRexLink('file:///home/alice/report.html', local(), (result) => answers.push(result));
    expect(answers).toEqual([
      { ok: false, message: 'Opening links for programs is turned off in the Muxus settings.' },
      { ok: false, message: 'Muxus opens web links, not files of the host.' },
    ]);
    expect(open).not.toHaveBeenCalled();
    expect(useDialogStore.getState().queue).toHaveLength(0);
  });

  it('does not let a program open one page after another without end', async () => {
    usePrefsStore.setState({ rexOpenLinks: 'open' });
    const context = local();
    const answers: RexOpenResult[] = [];
    for (let index = 0; index < 7; index += 1) {
      await openRexLink(`https://example.test/${index}`, context, (result) => answers.push(result));
    }
    expect(open).toHaveBeenCalledTimes(5);
    expect(answers.filter((answer) => !answer.ok)).toHaveLength(2);
  });
});

describe('a link to the far host itself', () => {
  beforeEach(() => {
    usePrefsStore.setState({ rexOpenLinks: 'open' });
  });

  it('opens as it is on this computer', async () => {
    await openRexLink('http://localhost:3000/app', local(), () => undefined);
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith('http://localhost:3000/app', '_blank', 'noopener');
  });

  it('has its port forwarded first, and opens where the forward answers', async () => {
    apiFetchMock.mockResolvedValueOnce({ forwardId: 'f1', localPort: 3000 });
    const answers: RexOpenResult[] = [];
    await openRexLink('http://localhost:3000/app?x=1', remote(), (result) => answers.push(result));
    expect(apiFetchMock).toHaveBeenCalledWith(
      '/api/environments/ssh/conn-1/ports',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ host: 'localhost', port: 3000, samePort: true }) }),
    );
    expect(open).toHaveBeenCalledWith('http://localhost:3000/app?x=1', '_blank', 'noopener');
    expect(answers).toEqual([{ ok: true }]);

    // The number was taken here: the link goes to the one the forward got.
    apiFetchMock.mockResolvedValueOnce({ forwardId: 'f2', localPort: 41234 });
    await openRexLink('http://[::1]:8080/', remote(), () => undefined);
    expect(apiFetchMock).toHaveBeenLastCalledWith(
      '/api/environments/ssh/conn-1/ports',
      expect.objectContaining({ body: JSON.stringify({ host: '::1', port: 8080, samePort: true }) }),
    );
    expect(open).toHaveBeenLastCalledWith('http://127.0.0.1:41234/', '_blank', 'noopener');

    // A server that listens on every address prints 0.0.0.0: the host itself as well.
    apiFetchMock.mockResolvedValueOnce({ forwardId: 'f3', localPort: 8001 });
    await openRexLink('http://0.0.0.0:8001/docs/', remote(), () => undefined);
    expect(apiFetchMock).toHaveBeenLastCalledWith(
      '/api/environments/ssh/conn-1/ports',
      expect.objectContaining({ body: JSON.stringify({ host: '127.0.0.1', port: 8001, samePort: true }) }),
    );
    expect(open).toHaveBeenLastCalledWith('http://127.0.0.1:8001/docs/', '_blank', 'noopener');
  });

  it('forwards the port a sign-in comes back to, and leaves the link as it is', async () => {
    const link = 'https://auth.example.test/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A8976%2Fcallback';
    apiFetchMock.mockResolvedValueOnce({ forwardId: 'f1', localPort: 8976 });
    await openRexLink(link, remote(), () => undefined);
    expect(apiFetchMock).toHaveBeenCalledWith(
      '/api/environments/ssh/conn-1/ports',
      expect.objectContaining({ body: JSON.stringify({ host: 'localhost', port: 8976, samePort: true }) }),
    );
    expect(open).toHaveBeenCalledWith(link, '_blank', 'noopener');
    expect(useToastStore.getState().toast).toBeNull();

    // The number is taken here: the page opens, and the person is told why coming back may fail.
    apiFetchMock.mockResolvedValueOnce({ forwardId: 'f2', localPort: 40001 });
    await openRexLink(link, remote(), () => undefined);
    expect(open).toHaveBeenLastCalledWith(link, '_blank', 'noopener');
    expect(useToastStore.getState().toast).toMatchObject({ severity: 'warning', message: 'Port 8976 is taken on this computer.' });
  });

  it('is not opened when its port cannot be forwarded, and the program hears why', async () => {
    apiFetchMock.mockRejectedValueOnce(new Error('Opening ports is not available with system OpenSSH.'));
    const answers: RexOpenResult[] = [];
    await openRexLink('http://localhost:3000/', remote(), (result) => answers.push(result));
    expect(open).not.toHaveBeenCalled();
    expect(answers).toEqual([
      { ok: false, message: 'Muxus could not forward port 3000 of the host: Opening ports is not available with system OpenSSH.' },
    ]);
  });

  it('says in the question which port is forwarded', async () => {
    usePrefsStore.setState({ rexOpenLinks: 'ask' });
    apiFetchMock.mockResolvedValueOnce({ forwardId: 'f1', localPort: 3000 });
    const asked = openRexLink('http://localhost:3000/', remote(), () => undefined);
    await settle();
    // Nothing is forwarded before the person agreed.
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(question().description)).toContain('Port 3000');
    useDialogStore.getState().resolveHead(true);
    await asked;
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('http://localhost:3000/', '_blank', 'noopener');
  });
});
