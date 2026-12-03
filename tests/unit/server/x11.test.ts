import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { parseDisplay } from '../../../server/src/x11/display.js';
import { LocalX11 } from '../../../server/src/x11/local-x11.js';
import { BundledXServer, probeX11Server, stageBundledServer, textSafeCookie } from '../../../server/src/x11/vcxsrv.js';
import { parseX11Setup, rewriteX11Setup, spliceX11Connection } from '../../../server/src/x11/x11-proxy.js';
import {
  FAMILY_INTERNET,
  FAMILY_INTERNET6,
  FAMILY_LOCAL,
  FAMILY_WILD,
  MIT_MAGIC_COOKIE,
  findXauthCookie,
  parseXauthority,
  serializeXauthority,
  xauthTargetForPeer,
  type XauthEntry,
} from '../../../server/src/x11/xauthority.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'muxus-x11-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;

describe('parseDisplay', () => {
  it('maps :n to the X11 Unix socket, with the abstract namespace as a Linux fallback', () => {
    expect(parseDisplay(':0', 'linux')).toEqual({
      endpoint: { kind: 'unix', path: '/tmp/.X11-unix/X0', abstract: '\0/tmp/.X11-unix/X0' },
      number: '0',
      screen: 0,
    });
    expect(parseDisplay('unix:1.2', 'darwin')).toEqual({
      endpoint: { kind: 'unix', path: '/tmp/.X11-unix/X1' },
      number: '1',
      screen: 2,
    });
  });

  it('keeps the display suffix in XQuartz launchd socket paths', () => {
    expect(parseDisplay('/private/tmp/com.apple.launchd.AbC/org.xquartz:0', 'darwin')?.endpoint).toEqual({
      kind: 'unix',
      path: '/private/tmp/com.apple.launchd.AbC/org.xquartz:0',
    });
  });

  it('uses TCP 6000+n for host displays and for :n on Windows', () => {
    expect(parseDisplay('localhost:10.0', 'linux')?.endpoint).toEqual({ kind: 'tcp', host: 'localhost', port: 6010 });
    expect(parseDisplay('workstation.example:1', 'linux')?.endpoint).toEqual({
      kind: 'tcp',
      host: 'workstation.example',
      port: 6001,
    });
    expect(parseDisplay('[fd00::5]:2', 'linux')?.endpoint).toEqual({ kind: 'tcp', host: 'fd00::5', port: 6002 });
    expect(parseDisplay(':0.0', 'win32')?.endpoint).toEqual({ kind: 'tcp', host: '127.0.0.1', port: 6000 });
  });

  it('rejects values that are not displays', () => {
    expect(parseDisplay('wayland-0', 'linux')).toBeUndefined();
    expect(parseDisplay('', 'linux')).toBeUndefined();
  });
});

describe('bundled X server cookies', () => {
  it('never contain bytes VcXsrv mangles when it reads the Xauthority file in text mode', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 4000; i++) {
      const cookie = textSafeCookie();
      expect(cookie).toHaveLength(16);
      // 0x1A ends a text-mode read and \r\n shrinks; either leaves VcXsrv
      // with no cookie, which makes it accept local clients without one.
      expect(cookie.includes(0x1a)).toBe(false);
      expect(cookie.includes(0x0d)).toBe(false);
      for (const byte of cookie) seen.add(byte);
    }
    expect(seen.size).toBe(254);
  });
});

describe('Xauthority', () => {
  const cookie = (byte: number) => Buffer.alloc(16, byte);
  const entry = (patch: Partial<XauthEntry>): XauthEntry => ({
    family: FAMILY_LOCAL,
    address: Buffer.from('workstation'),
    number: '0',
    name: MIT_MAGIC_COOKIE,
    data: cookie(1),
    ...patch,
  });

  it('round-trips the libXau record format', () => {
    const entries = [entry({}), entry({ family: FAMILY_WILD, address: Buffer.alloc(0), number: '10', data: cookie(2) })];
    expect(parseXauthority(serializeXauthority(entries))).toEqual(entries);
  });

  it('ignores a truncated trailing record', () => {
    const buf = serializeXauthority([entry({})]);
    expect(parseXauthority(Buffer.concat([buf, buf.subarray(0, 9)]))).toHaveLength(1);
  });

  it('picks the record Xlib would use for a display', () => {
    const entries = [
      entry({ address: Buffer.from('other-host'), data: cookie(9) }),
      entry({ number: '1', data: cookie(8) }),
      entry({ data: cookie(1) }),
      entry({ family: FAMILY_INTERNET, address: Buffer.from([10, 0, 0, 5]), data: cookie(3) }),
      entry({ family: FAMILY_INTERNET6, address: ipv6('fd00::5'), data: cookie(6) }),
    ];
    expect(findXauthCookie(entries, '0', { local: true }, 'workstation.example.com')?.data).toEqual(cookie(1));
    expect(findXauthCookie(entries, '1', { local: true }, 'workstation')?.data).toEqual(cookie(8));
    expect(findXauthCookie(entries, '0', xauthTargetForPeer('10.0.0.5'), 'workstation')?.data).toEqual(cookie(3));
    expect(findXauthCookie(entries, '0', xauthTargetForPeer('fd00::5'), 'workstation')?.data).toEqual(cookie(6));
    expect(findXauthCookie(entries, '2', { local: true }, 'workstation')).toBeUndefined();
    expect(
      findXauthCookie([entry({ family: FAMILY_WILD, number: '', data: cookie(4) })], '7', { local: true }, 'x')?.data,
    ).toEqual(cookie(4));
  });

  it('derives the record address from the connected peer, as libxcb does', () => {
    expect(xauthTargetForPeer('127.0.0.1')).toEqual({ local: true });
    expect(xauthTargetForPeer('::1')).toEqual({ local: true });
    expect(xauthTargetForPeer('::ffff:127.0.0.1')).toEqual({ local: true });
    expect(xauthTargetForPeer('192.168.1.20')).toEqual({
      local: false,
      family: FAMILY_INTERNET,
      address: Buffer.from([192, 168, 1, 20]),
    });
    expect(xauthTargetForPeer('::ffff:192.168.1.20')).toEqual({
      local: false,
      family: FAMILY_INTERNET,
      address: Buffer.from([192, 168, 1, 20]),
    });
    expect(xauthTargetForPeer('fe80::1:2%eth0')).toEqual({
      local: false,
      family: FAMILY_INTERNET6,
      address: ipv6('fe80::1:2'),
    });
    expect(xauthTargetForPeer('2001:db8::10.0.0.1')).toMatchObject({ family: FAMILY_INTERNET6 });
    expect((xauthTargetForPeer('2001:db8::10.0.0.1') as { address: Buffer }).address.subarray(12)).toEqual(
      Buffer.from([10, 0, 0, 1]),
    );
  });
});

/** Expected FamilyInternet6 bytes, built independently of the code under test. */
function ipv6(address: string): Buffer {
  const [head = '', tail = ''] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return Buffer.from(groups.flatMap((group) => {
    const value = Number.parseInt(group, 16);
    return [value >> 8, value & 0xff];
  }));
}

/** An X11 connection setup request as a client would send it. */
function setupRequest(littleEndian: boolean, name: string, data: Buffer): Buffer {
  const header = Buffer.from([littleEndian ? 0x6c : 0x42, 0, 0, 0, 0, 0]);
  if (littleEndian) header.writeUInt16LE(11, 2);
  else header.writeUInt16BE(11, 2);
  return rewriteX11Setup(Buffer.concat([header, Buffer.alloc(6)]), littleEndian, { name, data });
}

describe('X11 setup rewriting', () => {
  it('parses and rebuilds setup requests in both byte orders', () => {
    for (const littleEndian of [true, false]) {
      const request = setupRequest(littleEndian, MIT_MAGIC_COOKIE, Buffer.alloc(16, 7));
      expect(request).toHaveLength(12 + 20 + 16);
      const parsed = parseX11Setup(request);
      expect(parsed).toEqual({
        kind: 'complete',
        littleEndian,
        authName: MIT_MAGIC_COOKIE,
        authData: Buffer.alloc(16, 7),
        length: request.length,
      });
      const stripped = rewriteX11Setup(request, littleEndian);
      expect(stripped).toHaveLength(12);
      expect(stripped.subarray(0, 6)).toEqual(request.subarray(0, 6));
      expect(parseX11Setup(stripped)).toMatchObject({ kind: 'complete', authName: '', authData: Buffer.alloc(0) });
    }
  });

  it('waits for a complete request and rejects non-X11 data', () => {
    const request = setupRequest(true, MIT_MAGIC_COOKIE, Buffer.alloc(16));
    expect(parseX11Setup(request.subarray(0, 20))).toEqual({ kind: 'incomplete' });
    expect(parseX11Setup(Buffer.from('GET / HTTP/1.1\r\n'))).toEqual({ kind: 'invalid' });
  });
});

/** A forwarded channel as the splice sees it, fed by hand. */
function fakeChannel() {
  type Event = { kind: string; data?: Buffer };
  const queue: Event[] = [];
  let waiting: ((event: Event) => void) | undefined;
  const push = (event: Event) => {
    if (waiting) {
      waiting(event);
      waiting = undefined;
    } else {
      queue.push(event);
    }
  };
  const local = { close: vi.fn() };
  return {
    local,
    data: (chunk: Buffer) => push({ kind: 'data', data: chunk }),
    end: () => push({ kind: 'close' }),
    channel: {
      read: () =>
        new Promise<Event>((resolve) => {
          const next = queue.shift();
          if (next) resolve(next);
          else waiting = resolve;
        }),
      close: vi.fn(async () => undefined),
      // The engine carries the bytes from here on; the test only sees what it is handed.
      splice: vi.fn(async (_local: typeof local, _head?: Buffer) => undefined),
    },
  };
}

describe('spliceX11Connection', () => {
  const fake = Buffer.alloc(16, 0xaa);
  const real = { name: MIT_MAGIC_COOKIE, data: Buffer.alloc(16, 0x55) };

  it('swaps the fake cookie for the real one and then joins the two ends', async () => {
    const remote = fakeChannel();
    const done = spliceX11Connection(remote.channel, remote.local, { cookie: fake, auth: real });

    const firstRequest = Buffer.from([1, 2, 3, 4]);
    // The setup and the first request may arrive split across channel packets.
    const setup = Buffer.concat([setupRequest(true, MIT_MAGIC_COOKIE, fake), firstRequest]);
    remote.data(setup.subarray(0, 10));
    remote.data(setup.subarray(10));
    await done;

    expect(remote.channel.splice).toHaveBeenCalledOnce();
    const [joined, head] = remote.channel.splice.mock.calls[0]!;
    expect(joined).toBe(remote.local);
    // The X server sees its own credentials first, then what the client sent after the setup.
    const parsed = parseX11Setup(head!);
    expect(parsed).toMatchObject({ kind: 'complete', authName: MIT_MAGIC_COOKIE, authData: real.data });
    if (parsed.kind !== 'complete') return;
    expect(head!.subarray(parsed.length)).toEqual(firstRequest);
    expect(remote.channel.close).not.toHaveBeenCalled();
    expect(remote.local.close).not.toHaveBeenCalled();
  });

  it('closes both sides when the remote presents the wrong cookie', async () => {
    const remote = fakeChannel();
    const onRejected = vi.fn();
    const done = spliceX11Connection(remote.channel, remote.local, { cookie: fake, auth: real, onRejected });

    remote.data(setupRequest(false, MIT_MAGIC_COOKIE, Buffer.alloc(16, 0xab)));
    await done;
    expect(onRejected).toHaveBeenCalledWith('wrong X11 authentication cookie');
    expect(remote.channel.close).toHaveBeenCalledOnce();
    expect(remote.local.close).toHaveBeenCalledOnce();
    // Nothing reached the X server.
    expect(remote.channel.splice).not.toHaveBeenCalled();
  });

  it('closes both sides when what arrives is not an X11 setup, or ends before one', async () => {
    const http = fakeChannel();
    const onRejected = vi.fn();
    const rejected = spliceX11Connection(http.channel, http.local, { cookie: fake, auth: real, onRejected });
    http.data(Buffer.from('GET / HTTP/1.1\r\n'));
    await rejected;
    expect(onRejected).toHaveBeenCalledWith('not an X11 connection setup');
    expect(http.channel.splice).not.toHaveBeenCalled();

    const early = fakeChannel();
    const ended = spliceX11Connection(early.channel, early.local, { cookie: fake, auth: real, onRejected });
    early.data(setupRequest(true, MIT_MAGIC_COOKIE, fake).subarray(0, 6));
    early.end();
    await ended;
    expect(early.channel.close).toHaveBeenCalledOnce();
    expect(early.local.close).toHaveBeenCalledOnce();
    expect(early.channel.splice).not.toHaveBeenCalled();
    expect(onRejected).toHaveBeenCalledOnce();
  });
});

class FakeChild extends EventEmitter {
  killed = false;
  kill(): boolean {
    this.killed = true;
    queueMicrotask(() => this.emit('exit', null, 'SIGTERM'));
    return true;
  }
}

describe('BundledXServer', () => {
  /**
   * `busyPorts` are taken before the scan; `racedPorts` are grabbed by some
   * other X server between the scan and VcXsrv binding them.
   */
  function fixture(busyPorts: number[], racedPorts: number[] = []) {
    const directory = mkdtempSync(path.join(tmp, 'vcxsrv-'));
    writeFileSync(path.join(directory, 'vcxsrv.exe'), '');
    const listening = new Set(busyPorts);
    const raced = new Set(racedPorts);
    const spawns: Array<{ executable: string; args: string[]; child: FakeChild }> = [];
    const server = new BundledXServer(directory, log, {
      authDirectory: directory,
      portInUse: async (port) => listening.has(port),
      probeServer: async (port) => (raced.has(port) ? 'foreign' : listening.has(port) ? 'ours' : 'down'),
      spawnServer: (executable, args) => {
        const child = new FakeChild();
        spawns.push({ executable, args, child });
        // The server starts listening on its display port shortly after launch.
        setTimeout(() => listening.add(6000 + Number(args[0]!.slice(1))), 5);
        child.once('exit', () => listening.delete(6000 + Number(args[0]!.slice(1))));
        return child as never;
      },
    });
    return { directory, server, spawns };
  }

  it('starts one server on the first free display with a private cookie', async () => {
    const { directory, server, spawns } = fixture([6010, 6011]);
    const [first, second] = await Promise.all([server.ensureRunning(), server.ensureRunning()]);
    expect(first).toBe(second);
    expect(spawns).toHaveLength(1);
    expect(first.display).toBe(12);
    expect(first.port).toBe(6012);
    expect(spawns[0]!.executable).toBe(path.join(directory, 'vcxsrv.exe'));
    const authFile = spawns[0]!.args[spawns[0]!.args.indexOf('-auth') + 1]!;
    expect(spawns[0]!.args).toEqual(
      expect.arrayContaining([':12', '-multiwindow', '-noclipboard', '-noreset', '-silent-dup-error']),
    );
    expect(first.clipboard).toBe(false);
    expect(parseXauthority(readFileSync(authFile))).toEqual([
      { family: FAMILY_WILD, address: Buffer.alloc(0), number: '12', name: MIT_MAGIC_COOKIE, data: first.auth.data },
    ]);
    server.close();
    expect(spawns[0]!.child.killed).toBe(true);
  });

  it('starts a fresh server after the previous one exits', async () => {
    const { server, spawns } = fixture([]);
    const first = await server.ensureRunning();
    spawns[0]!.child.emit('exit', 0, null);
    const second = await server.ensureRunning();
    expect(spawns).toHaveLength(2);
    expect(second.auth.data.equals(first.auth.data)).toBe(false);
    server.close();
  });

  it('switches clipboard sharing only while no forwarded windows are open', async () => {
    const { server, spawns } = fixture([]);
    const plain = await server.ensureRunning(false);

    // Windows are open: keep the running server rather than closing them.
    expect(await server.ensureRunning(true, false)).toBe(plain);
    expect(spawns).toHaveLength(1);

    const shared = await server.ensureRunning(true, true);
    expect(spawns).toHaveLength(2);
    expect(spawns[0]!.child.killed).toBe(true);
    expect(spawns[1]!.args).toContain('-clipboard');
    expect(shared.clipboard).toBe(true);
    expect(await server.ensureRunning(true, true)).toBe(shared);
    server.close();
  });

  it('probes readiness with an authenticated X11 connection setup', async () => {
    const cookie = { name: MIT_MAGIC_COOKIE, data: Buffer.alloc(16, 0x11) };
    // A stand-in X server that answers Success (1) only for this cookie.
    const xServer = net.createServer((socket) =>
      socket.once('data', (chunk: Buffer) => {
        const setup = parseX11Setup(chunk);
        socket.end(Buffer.from([setup.kind === 'complete' && setup.authData.equals(cookie.data) ? 1 : 0]));
      }),
    );
    await new Promise<void>((resolve) => xServer.listen(0, '127.0.0.1', resolve));
    const port = (xServer.address() as net.AddressInfo).port;
    try {
      expect(await probeX11Server(port, cookie)).toBe('ours');
      expect(await probeX11Server(port, { ...cookie, data: Buffer.alloc(16) })).toBe('foreign');
    } finally {
      await new Promise((resolve) => xServer.close(resolve));
    }
    expect(await probeX11Server(port, cookie)).toBe('down');
  });

  it('moves to the next display when another X server wins the race for it', async () => {
    const { server, spawns } = fixture([], [6010]);
    const running = await server.ensureRunning();
    expect(running.display).toBe(11);
    expect(spawns.map((spawn) => spawn.args[0])).toEqual([':10', ':11']);
    expect(spawns[0]!.child.killed).toBe(true);
    // The loser's exit must not reset the start that is still in progress.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await server.ensureRunning()).toBe(running);
    expect(spawns).toHaveLength(2);
    server.close();
  });

  it('reports a server that exits during startup', async () => {
    const directory = mkdtempSync(path.join(tmp, 'vcxsrv-'));
    writeFileSync(path.join(directory, 'vcxsrv.exe'), '');
    const server = new BundledXServer(directory, log, {
      authDirectory: directory,
      portInUse: async () => false,
      probeServer: async () => 'down',
      spawnServer: () => {
        const child = new FakeChild();
        setTimeout(() => child.emit('exit', 1, null), 5);
        return child as never;
      },
    });
    await expect(server.ensureRunning()).rejects.toThrow(/failed to start \(exited with code 1\)/);
    server.close();
  });

  it('logs what VcXsrv wrote before it stopped', async () => {
    const directory = mkdtempSync(path.join(tmp, 'vcxsrv-'));
    const warn = vi.fn();
    const server = new BundledXServer(directory, { ...(log as object), warn } as never, {
      authDirectory: directory,
      portInUse: async () => false,
      probeServer: async () => 'down',
      spawnServer: (_executable, args) => {
        const child = new FakeChild();
        writeFileSync(args[args.indexOf('-logfile') + 1]!, 'Welcome\r\n\r\nXKB: Failed to compile keymap\r\n');
        setTimeout(() => child.emit('exit', 1, null), 5);
        return child as never;
      },
    });
    await expect(server.ensureRunning()).rejects.toThrow(/failed to start/);
    expect(warn).toHaveBeenCalledWith(
      { display: 10, reason: 'exited with code 1', serverLog: ['Welcome', 'XKB: Failed to compile keymap'] },
      'bundled X server stopped',
    );
    server.close();
    expect(existsSync(path.join(directory, 'muxus-x11-10.log'))).toBe(false);
  });
});

describe('stageBundledServer', () => {
  function shipped(version: string): string {
    const directory = mkdtempSync(path.join(tmp, 'shipped-'));
    writeFileSync(path.join(directory, 'vcxsrv.exe'), version);
    mkdirSync(path.join(directory, 'xkbdata'));
    writeFileSync(path.join(directory, 'xkbdata', 'rules'), version);
    return directory;
  }

  it('copies the server once and again after an update', async () => {
    const target = path.join(mkdtempSync(path.join(tmp, 'staged-')), 'Muxus', 'vcxsrv');
    const first = shipped('one');
    expect(await stageBundledServer(first, target)).toBe(realpathSync.native(target));
    expect(readFileSync(path.join(target, 'xkbdata', 'rules'), 'utf8')).toBe('one');

    // Reused as it is: nothing is copied over a file changed since.
    writeFileSync(path.join(target, 'xkbdata', 'rules'), 'kept');
    await stageBundledServer(first, target);
    expect(readFileSync(path.join(target, 'xkbdata', 'rules'), 'utf8')).toBe('kept');

    // An update ships in another directory and replaces the whole copy.
    writeFileSync(path.join(target, 'stale'), '');
    await stageBundledServer(shipped('two'), target);
    expect(readFileSync(path.join(target, 'vcxsrv.exe'), 'utf8')).toBe('two');
    expect(readFileSync(path.join(target, 'xkbdata', 'rules'), 'utf8')).toBe('two');
    expect(existsSync(path.join(target, 'stale'))).toBe(false);
  });

  it('finishes a copy that was interrupted', async () => {
    const target = path.join(mkdtempSync(path.join(tmp, 'staged-')), 'vcxsrv');
    const source = shipped('one');
    mkdirSync(target);
    writeFileSync(path.join(target, 'vcxsrv.exe'), 'half');
    await stageBundledServer(source, target);
    expect(readFileSync(path.join(target, 'vcxsrv.exe'), 'utf8')).toBe('one');
  });

  it('says where the copy could not be made', async () => {
    const blocked = path.join(mkdtempSync(path.join(tmp, 'staged-')), 'file');
    writeFileSync(blocked, '');
    await expect(stageBundledServer(shipped('one'), path.join(blocked, 'vcxsrv'))).rejects.toThrow(
      /could not copy the bundled X server to /,
    );
  });
});

describe('LocalX11', () => {
  it('forwards by default only with the bundled server', () => {
    const directory = mkdtempSync(path.join(tmp, 'bundled-'));
    writeFileSync(path.join(directory, 'vcxsrv.exe'), '');
    const bundled = new LocalX11({ log, bundledServerDirectory: directory, env: { DISPLAY: ':0' }, platform: 'win32' });
    expect(bundled.status()).toEqual({
      source: 'bundled',
      enabled: true,
      forwardByDefault: true,
      clipboard: false,
      defaults: { enabled: true, forwardByDefault: true },
    });
    expect(bundled.wanted(undefined)).toBe(true);
    expect(bundled.wanted(false)).toBe(false);

    const display = new LocalX11({ log, env: { DISPLAY: ':0.1' }, platform: 'linux' });
    expect(display.status()).toMatchObject({ source: 'display', display: ':0.1', enabled: true, forwardByDefault: false });
    expect(display.wanted(undefined)).toBe(false);
    expect(display.wanted(true)).toBe(true);
    expect(display.screen()).toBe(1);

    const none = new LocalX11({ log, bundledServerDirectory: path.join(tmp, 'missing'), env: {}, platform: 'win32' });
    expect(none.status()).toMatchObject({ source: 'none', enabled: true, forwardByDefault: false });
    expect(none.wanted(true)).toBe(false);
    expect(none.missingServerMessage()).toMatch(/no bundled X server/);
  });

  it('starts switched off on macOS until the user turns X11 on', () => {
    const mac = new LocalX11({ log, env: { DISPLAY: '/private/tmp/com.apple.launchd.x/org.xquartz:0' }, platform: 'darwin' });
    expect(mac.status()).toMatchObject({
      source: 'display',
      enabled: false,
      defaults: { enabled: false, forwardByDefault: false },
    });
    expect(mac.enabled()).toBe(false);
    // Even an explicit ForwardX11 yes stays quiet while X11 is off.
    expect(mac.wanted(true)).toBe(false);

    mac.applySettings({ enabled: true, clipboard: false });
    expect(mac.wanted(true)).toBe(true);
    expect(mac.wanted(undefined)).toBe(false);
    mac.applySettings({ enabled: true, forwardByDefault: true, clipboard: false });
    expect(mac.wanted(undefined)).toBe(true);
    // Unset switches return to their platform default.
    mac.applySettings({ clipboard: false });
    expect(mac.enabled()).toBe(false);
  });

  it('gives every SSH transport its own bundled display', async () => {
    const directory = mkdtempSync(path.join(tmp, 'bundled-'));
    writeFileSync(path.join(directory, 'vcxsrv.exe'), '');
    const listening = new Set<number>();
    const children: FakeChild[] = [];
    const x11 = new LocalX11({
      log,
      bundledServerDirectory: directory,
      env: {},
      platform: 'win32',
      bundled: {
        authDirectory: directory,
        portInUse: async (port) => listening.has(port),
        probeServer: async (port) => (listening.has(port) ? 'ours' : 'down'),
        spawnServer: (_executable, args) => {
          const child = new FakeChild();
          const port = 6000 + Number(args[0]!.slice(1));
          children.push(child);
          setTimeout(() => listening.add(port), 5);
          child.once('exit', () => listening.delete(port));
          return child as never;
        },
      },
    });
    const hostA = {};
    const hostB = {};

    // Concurrent first windows from two hosts must not end up on one display.
    const [a, b] = await Promise.all([x11.bundledServer(hostA), x11.bundledServer(hostB)]);
    expect(a.display).not.toBe(b.display);
    expect(a.auth.data.equals(b.auth.data)).toBe(false);
    expect(await x11.bundledServer(hostA)).toBe(a);

    // A closed transport takes its display down; the others keep theirs.
    x11.release(hostA);
    expect(children[0]!.killed).toBe(true);
    expect(children[1]!.killed).toBe(false);
    expect(await x11.bundledServer(hostB)).toBe(b);
    x11.close();
    expect(children[1]!.killed).toBe(true);
  });

  it('runs every bundled display from one copy when the server cannot run in place', async () => {
    const directory = mkdtempSync(path.join(tmp, 'bundled-'));
    writeFileSync(path.join(directory, 'vcxsrv.exe'), '');
    const runDirectory = path.join(mkdtempSync(path.join(tmp, 'run-')), 'vcxsrv');
    const listening = new Set<number>();
    const spawns: Array<{ executable: string; cwd: string }> = [];
    const x11 = new LocalX11({
      log,
      bundledServerDirectory: directory,
      bundledServerRunDirectory: runDirectory,
      env: {},
      platform: 'win32',
      bundled: {
        authDirectory: directory,
        portInUse: async (port) => listening.has(port),
        probeServer: async (port) => (listening.has(port) ? 'ours' : 'down'),
        spawnServer: (executable, args, cwd) => {
          // The copy is complete before anything runs from it.
          expect(existsSync(path.join(runDirectory, 'vcxsrv.exe'))).toBe(true);
          spawns.push({ executable, cwd });
          listening.add(6000 + Number(args[0]!.slice(1)));
          return new FakeChild() as never;
        },
      },
    });
    await Promise.all([x11.bundledServer({}), x11.bundledServer({})]);
    const copy = realpathSync.native(runDirectory);
    expect(spawns).toEqual([
      { executable: path.join(copy, 'vcxsrv.exe'), cwd: copy },
      { executable: path.join(copy, 'vcxsrv.exe'), cwd: copy },
    ]);
    x11.close();
  });

  it('connects to $DISPLAY with the cookie from XAUTHORITY', async () => {
    const socketDir = mkdtempSync(path.join(tmp, 'display-'));
    const socketPath = path.join(socketDir, 'xsock:3');
    const xauthority = path.join(socketDir, 'Xauthority');
    writeFileSync(
      xauthority,
      serializeXauthority([
        { family: FAMILY_WILD, address: Buffer.alloc(0), number: '3', name: MIT_MAGIC_COOKIE, data: Buffer.alloc(16, 3) },
      ]),
    );
    const accepted = new Promise<net.Socket>((resolve) => {
      const server = net.createServer((socket) => {
        server.close();
        resolve(socket);
      });
      server.listen(socketPath);
    });
    const x11 = new LocalX11({
      log,
      env: { DISPLAY: `${path.join(socketDir, 'xsock')}:3`, XAUTHORITY: xauthority },
      platform: 'linux',
    });
    const connection = await x11.connect();
    (await accepted).destroy();
    connection.stream.close();
    connection.release();
    expect(connection.auth).toEqual({ name: MIT_MAGIC_COOKIE, data: Buffer.alloc(16, 3) });
  });
});
