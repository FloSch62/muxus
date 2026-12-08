import { generateKeyPairSync } from 'node:crypto';
import net, { type AddressInfo } from 'node:net';
import { Server } from 'ssh2';
import { afterEach, describe, expect, it } from 'vitest';
import { RexHosts } from '../../../server/src/rex/hosts.js';
import { sshRexDial } from '../../../server/src/rex/server.js';
import { RexTerminal } from '../../../server/src/rex/terminal.js';
import { SshTransport } from '../../../server/src/ssh/engine.js';
import { FakeRex } from './rex-fake.js';

const HOST_KEY = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
}).privateKey;

const CLIENT = { name: 'Muxus', version: '0.0.0-test' };
const closers: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

/**
 * An sshd stand-in whose only service is what `ssh -L local:/remote/socket`
 * asks for: channels to Unix sockets on its side. `allowed` plays
 * AllowStreamLocalForwarding.
 */
async function startSshd(allowed = true): Promise<{ port: number; asked: string[] }> {
  const asked: string[] = [];
  const server = new Server({ hostKeys: [HOST_KEY] }, (connection) => {
    connection.on('error', () => undefined);
    connection.on('authentication', (ctx) => ctx.accept());
    connection.on('ready', () => {
      connection.on('openssh.streamlocal', (accept, reject, info) => {
        asked.push(info.socketPath);
        if (!allowed) {
          reject();
          return;
        }
        const socket = net.connect(info.socketPath);
        socket.once('error', () => reject());
        socket.once('connect', () => {
          socket.removeAllListeners('error');
          const channel = accept();
          socket.pipe(channel).pipe(socket);
          socket.on('error', () => channel.destroy());
          channel.on('error', () => socket.destroy());
          channel.on('close', () => socket.destroy());
        });
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(() => {
    server.close();
  });
  return { port: (server.address() as AddressInfo).port, asked };
}

async function connect(port: number): Promise<SshTransport> {
  const transport = new SshTransport({ host: '127.0.0.1', port, verifyHostKey: async () => true });
  closers.push(() => transport.close());
  await transport.connect();
  expect((await transport.authNone('alice')).success).toBe(true);
  return transport;
}

describe('Rex over an SSH connection', () => {
  it('attaches to a terminal through channels to the server’s socket', async () => {
    const rex = await FakeRex.start();
    closers.push(() => rex.stop());
    const block = rex.addBlock('shell', 'alice@box:~$ ');
    const session = rex.addSession('work', [{ blocks: [block] }]);
    const sshd = await startSshd();
    const transport = await connect(sshd.port);

    const terminal = await RexTerminal.attach({
      dial: sshRexDial(transport, rex.socketPath),
      client: CLIENT,
      sessionId: session.id,
      blockId: block.id,
      cols: 100,
      rows: 30,
    });
    closers.push(() => terminal.close());
    let output = '';
    terminal.onData((data) => (output += data.toString()));
    expect(output).toBe('\x1bcalice@box:~$ ');
    // One channel for requests and one for the terminal's output.
    expect(sshd.asked).toEqual([rex.socketPath, rex.socketPath]);

    terminal.write(Buffer.from('uname\r'));
    await terminal.drain();
    expect(block.written.join('')).toBe('uname\r');
    // Enough output to need more than one SSH window.
    const flood = 'x'.repeat(3 * 1024 * 1024);
    rex.output(block, flood);
    await expect.poll(() => output.length, { timeout: 15_000 }).toBe('\x1bcalice@box:~$ '.length + flood.length);

    const ended = new Promise<void>((resolve) => terminal.onClose(() => resolve()));
    transport.close();
    await ended;
    expect(terminal.ending()?.reason).toBe('disconnected');
  }, 30_000);

  it('reads a host’s sessions and says why when the SSH server forbids the way there', async () => {
    const rex = await FakeRex.start();
    closers.push(() => rex.stop());
    rex.addSession('work', [{ blocks: [rex.addBlock()] }]);
    const status = {
      status: 'ran' as const,
      exitCode: 0,
      stdout: JSON.stringify({ endpoint: `unix://${rex.socketPath}`, rex_version: '1.0.2' }),
      stderr: '',
    };

    const open = await connect((await startSshd()).port);
    const hosts = new RexHosts(CLIENT);
    closers.push(() => hosts.close());
    const reading = await hosts.read(
      { key: 'open', run: async () => new Map(), dial: (socket) => sshRexDial(open, socket) },
      status,
    );
    expect(reading.environment?.sessions.map((session) => session.label)).toEqual(['work']);

    const shut = await connect((await startSshd(false)).port);
    const refused = await hosts.read(
      { key: 'shut', run: async () => new Map(), dial: (socket) => sshRexDial(shut, socket) },
      status,
    );
    expect(refused.environment).toMatchObject({ kind: 'rex', running: true, sessions: [] });
    // Said in terms of what to change on the host, not as a channel number.
    expect(refused.problem).toContain(`did not open a connection to the Rex socket ${rex.socketPath}`);
    expect(refused.problem).toContain('AllowStreamLocalForwarding');
  }, 30_000);
});
