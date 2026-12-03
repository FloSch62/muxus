// CI smoke test for the X server packaged with Windows builds: start it from
// the unpacked app exactly as Muxus does, then complete an X11 connection
// setup with the generated cookie and confirm a wrong cookie is refused.
//
//   node hack/smoke-x11-server.mjs   (after `pnpm build` and `pack:dir`)
//
// Options:
//   --directory DIR       the packaged X server, instead of the unpacked app's
//   --run-directory DIR   run it from a copy in DIR, as the Microsoft Store build does
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { LocalX11 } from '../server/dist/x11/local-x11.js';
import { rewriteX11Setup } from '../server/dist/x11/x11-proxy.js';

const { values: options } = parseArgs({
  options: { directory: { type: 'string' }, 'run-directory': { type: 'string' } },
});

function unpackedServerDirectory() {
  const release = path.resolve('electron/release');
  const unpacked = readdirSync(release).filter((name) => /^win-.*unpacked$/.test(name));
  assert.equal(unpacked.length, 1, `Expected one unpacked Windows app in ${release}`);
  return path.join(release, unpacked[0], 'resources', 'vcxsrv');
}
const directory = options.directory ? path.resolve(options.directory) : unpackedServerDirectory();
const runDirectory = options['run-directory'] ? path.resolve(options['run-directory']) : undefined;

const print = (level) => (obj, msg) => console.log(`[${level}]`, msg ?? '', typeof obj === 'string' ? obj : JSON.stringify(obj));
const log = { info: print('info'), warn: print('warn'), error: print('error'), debug: () => undefined };
const x11 = new LocalX11({
  log,
  bundledServerDirectory: directory,
  bundledServerRunDirectory: runDirectory,
  env: {},
  platform: 'win32',
});

/**
 * Send a little-endian protocol 11.0 setup request and read the whole reply,
 * which can arrive in several chunks: an 8-byte header whose bytes 6-7 give
 * the length of the rest in 4-byte units.
 */
async function handshake(port, auth) {
  const socket = net.connect(port, '127.0.0.1');
  try {
    const header = Buffer.from([0x6c, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    socket.write(rewriteX11Setup(header, true, auth));
    const reply = await new Promise((resolve, reject) => {
      let received = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        received = Buffer.concat([received, chunk]);
        if (received.length >= 8 && received.length >= 8 + received.readUInt16LE(6) * 4) resolve(received);
      });
      socket.once('error', reject);
      socket.once('close', () => reject(new Error(`the X server closed after ${received.length} bytes`)));
      setTimeout(() => reject(new Error('no reply from the X server')), 10_000);
    });
    return reply;
  } finally {
    socket.destroy();
  }
}

try {
  assert.equal(x11.status().source, 'bundled');
  // The way a session reaches the display: a connection made by the SSH engine,
  // whose bytes stay out of JavaScript. It proves the display answers; the
  // setup below needs to read the reply, so it brings a socket of its own.
  const local = await x11.connect();
  local.stream.close();
  local.release();
  const { auth } = local;
  assert.ok(auth, 'the bundled server must use a cookie');
  const { port } = await x11.bundledServer(x11);

  const accepted = await handshake(port, auth);
  assert.equal(accepted[0], 1, `X server refused the Muxus cookie: ${accepted.subarray(8).toString('latin1')}`);
  const vendorLength = accepted.readUInt16LE(24);
  console.log(`X11 setup accepted by "${accepted.subarray(40, 40 + vendorLength).toString('latin1')}"`);

  const refused = await handshake(port, { name: auth.name, data: Buffer.alloc(auth.data.length, 0) });
  assert.equal(refused[0], 0, 'X server accepted a connection with the wrong cookie');
  console.log('X11 setup with a wrong cookie refused');

  // Every client has left again. The server must stay up past the 5 seconds
  // its window manager waits after a failed first connection: a server reset
  // at this point made VcXsrv exit then, closing all forwarded windows.
  await new Promise((resolve) => setTimeout(resolve, 8_000));
  const later = await handshake(port, auth);
  assert.equal(later[0], 1, 'the X server stopped accepting connections once its first clients had left');
  console.log('X server still up after its clients left');
} finally {
  x11.close();
}
