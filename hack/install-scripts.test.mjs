// The install scripts the website serves. Nothing is downloaded or installed:
// a stand-in for curl hands out the files below. The Install commands workflow
// runs both scripts for real.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { GLIBC_FLOOR } from './verify-linux-glibc.mjs';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const script = read('docs/install.sh');

// The checksums of 0.17.2 as published, with their signature.
const CHECKSUMS = `969be54e4a7d48891589ee2819aa475f35d65e2d2fba21ec54b25972b7b8f4d2  muxus-0.17.2-linux-amd64.deb
730ee82841759f86b74dae289de4993acabcdcfff70fa5344c559370f5179b2e  muxus-0.17.2-linux-x86_64.AppImage
`;
const SIGNATURE = `-----BEGIN PGP SIGNATURE-----

iHUEABYKAB0WIQSJvcpxiOG0GRXiWkA/Stu4nMhtlgUCayOk1wAKCRA/Stu4nMht
lhbJAP4zM47v3cQKHR+SdzSPX+xA9mkkL6BOztYGYaO9DkX7gwD/fvQVVoVwUdO6
WW3tvDzX5M1znPOIG4HPybHsvZR2Bg0=
=nwYC
-----END PGP SIGNATURE-----
`;

function install(t, { files = {}, glibc = GLIBC_FLOOR } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'muxus-install-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const served = path.join(directory, 'served');
  const bin = path.join(directory, 'bin');
  mkdirSync(served);
  mkdirSync(bin);
  const responses = {
    'latest.json': JSON.stringify({ version: '0.17.2' }),
    'SHA256SUMS-linux.txt': CHECKSUMS,
    'SHA256SUMS-linux.txt.asc': SIGNATURE,
    'muxus-0.17.2-linux-amd64.deb': 'swapped',
    'muxus-0.17.2-linux-x86_64.AppImage': 'swapped',
    ...files,
  };
  for (const [name, content] of Object.entries(responses)) writeFileSync(path.join(served, name), content);
  const command = (name, body) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  command('curl', `while [ $# -gt 0 ]; do case $1 in -o) out=$2; shift ;; https://*) url=$1 ;; esac; shift; done
cp "${served}/\${url##*/}" "$out"`);
  command('uname', 'if [ "$1" = -m ]; then echo x86_64; else echo Linux; fi');
  command('getconf', `echo "glibc ${glibc}"`);
  // No package of this computer's may stand in the way, and none may be changed.
  for (const name of ['dpkg-query', 'rpm']) command(name, 'exit 1');
  for (const name of ['sudo', 'apt-get', 'dnf', 'zypper']) command(name, `touch "${directory}/changed"`);
  const home = path.join(directory, 'home');
  mkdirSync(home);
  const result = spawnSync('sh', [], {
    input: script,
    encoding: 'utf8',
    env: { HOME: home, PATH: `${bin}:${process.env.PATH}`, TMPDIR: directory },
  });
  assert.throws(() => readFileSync(path.join(directory, 'changed')), { code: 'ENOENT' }, 'Nothing may be installed');
  assert.throws(() => readFileSync(path.join(home, '.local/bin/muxus')), { code: 'ENOENT' }, 'Nothing may be installed');
  return result;
}

await test('checks Linux releases against the committed release key', () => {
  assert.ok(script.includes(read('.github/release-keys/linux-signing-key.asc').trim()));
});

await test('asks for the glibc the Linux packages are built for', (t) => {
  assert.ok(script.includes(`printf '%s\\n' ${GLIBC_FLOOR} "$glibc"`));
  const { status, stderr } = install(t, { glibc: '2.36' });
  assert.equal(status, 1);
  assert.match(stderr, /needs glibc 2\.39 or newer.*This system has 2\.36\./);
});

await test('refuses a package that does not match its checksum', (t) => {
  const { status, stderr } = install(t);
  assert.equal(status, 1);
  assert.match(stderr, /the checksum of muxus-0\.17\.2-linux-\S+ does not match/);
});

await test('refuses checksums that the release key did not sign', { skip: spawnSync('gpg', ['--version']).error && 'needs gpg' }, (t) => {
  const { status, stderr } = install(t, { files: { 'SHA256SUMS-linux.txt': CHECKSUMS.replace('969be5', '000000') } });
  assert.equal(status, 1);
  assert.match(stderr, /the signature of release 0\.17\.2 is not valid/);
});

await test('does nothing when the download of the script is cut short', () => {
  const { stdout, stderr } = spawnSync('sh', [], { input: script.slice(0, script.lastIndexOf('main')), encoding: 'utf8' });
  assert.equal(stdout + stderr, '');
});

// Windows PowerShell reads a script without a declared charset as Latin-1.
await test('keeps both scripts to ASCII', () => {
  for (const file of ['docs/install.sh', 'docs/install.ps1']) assert.match(read(file), /^[\n\x20-\x7e]*$/, file);
});
