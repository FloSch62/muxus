import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { KnownHostsStore, fingerprintSha256, hostKeyType, isNullDevice } from '../../../server/src/ssh/known-hosts.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'muxus-knownhosts-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let counter = 0;
function freshFile(): string {
  return path.join(tmp, `known_hosts-${counter++}`);
}

/** Build a syntactically valid SSH key blob: uint32 length + type + random payload. */
function makeKey(type = 'ssh-ed25519'): Buffer {
  const name = Buffer.from(type, 'latin1');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(name.length, 0);
  return Buffer.concat([len, name, randomBytes(32)]);
}

function hashedEntry(host: string, key: Buffer): string {
  const salt = randomBytes(20);
  const mac = createHmac('sha1', salt).update(host).digest();
  return `|1|${salt.toString('base64')}|${mac.toString('base64')} ${hostKeyType(key)} ${key.toString('base64')}`;
}

const missing = path.join(tmp, 'no-global-file');

describe('KnownHostsStore', () => {
  it('reports unknown hosts, then ok after record (TOFU)', () => {
    const store = new KnownHostsStore(freshFile(), missing);
    const key = makeKey();
    expect(store.verify('example.com', 22, key)).toEqual({ state: 'unknown' });
    store.record('example.com', 22, key);
    expect(store.verify('example.com', 22, key)).toEqual({ state: 'ok' });
  });

  it('reads every configured user file but records into the first', () => {
    const primary = freshFile();
    const extra = freshFile();
    const key = makeKey();
    writeFileSync(extra, `readonly.example ${hostKeyType(key)} ${key.toString('base64')}\n`);
    const store = new KnownHostsStore([primary, extra], missing);
    expect(store.verify('readonly.example', 22, key)).toEqual({ state: 'ok' });
    store.record('new.example', 22, key);
    expect(readFileSync(primary, 'utf8')).toContain('new.example');
    expect(readFileSync(extra, 'utf8')).not.toContain('new.example');
  });

  it('UserKnownHostsFile none: nothing matches and record is a no-op', () => {
    const store = new KnownHostsStore([], missing);
    const key = makeKey();
    expect(store.verify('example.com', 22, key)).toEqual({ state: 'unknown' });
    expect(() => store.record('example.com', 22, key)).not.toThrow();
    expect(store.verify('example.com', 22, key)).toEqual({ state: 'unknown' });
  });

  it('UserKnownHostsFile set to the null device discards accepted keys', () => {
    const store = new KnownHostsStore(os.devNull, missing);
    const key = makeKey();
    expect(() => store.record('example.com', 22, key)).not.toThrow();
    expect(store.verify('example.com', 22, key)).toEqual({ state: 'unknown' });
  });

  it('knows the null device by every name a config on Windows gives it', () => {
    for (const name of ['NUL', 'nul', '/dev/null', os.devNull, '\\\\.\\nul', '\\.\\nul']) {
      expect(isNullDevice(name, 'win32')).toBe(true);
    }
    for (const name of ['C:\\Users\\nul.txt', '~/nul', 'null', '/dev/null.old']) {
      expect(isNullDevice(name, 'win32')).toBe(false);
    }
    expect(isNullDevice('/dev/null', 'linux')).toBe(true);
    expect(isNullDevice('NUL', 'linux')).toBe(false);
  });

  it('stores non-22 ports in [host]:port notation', () => {
    const file = freshFile();
    const store = new KnownHostsStore(file, missing);
    const key = makeKey();
    store.record('example.com', 2222, key);
    expect(readFileSync(file, 'utf8')).toContain('[example.com]:2222 ssh-ed25519');
    expect(store.verify('example.com', 2222, key)).toEqual({ state: 'ok' });
    expect(store.verify('example.com', 22, key)).toEqual({ state: 'unknown' });
  });

  it('matches hashed and wildcard entries', () => {
    const file = freshFile();
    const key = makeKey();
    const key2 = makeKey('ssh-rsa');
    writeFileSync(file, `${hashedEntry('secret.example.com', key)}\n*.wild.example.com ${hostKeyType(key2)} ${key2.toString('base64')}\n`);
    const store = new KnownHostsStore(file, missing);
    expect(store.verify('secret.example.com', 22, key)).toEqual({ state: 'ok' });
    expect(store.verify('a.wild.example.com', 22, key2)).toEqual({ state: 'ok' });
  });

  it('names the key types trusted for a host, however its lines are written', () => {
    const file = freshFile();
    const line = (hosts: string, type: string) => `${hosts} ${type} ${makeKey(type).toString('base64')}`;
    writeFileSync(
      file,
      [
        hashedEntry('example.com', makeKey('ecdsa-sha2-nistp256')),
        line('*.com,!other.com', 'ssh-rsa'),
        `@revoked ${line('example.com', 'ssh-ed25519')}`,
        `@cert-authority ${line('*.com', 'ecdsa-sha2-nistp384')}`,
        line('[example.com]:2222', 'ecdsa-sha2-nistp521'),
      ].join('\n'),
    );
    const store = new KnownHostsStore(file, missing);
    expect(store.keyTypes('example.com', 22)).toEqual(new Set(['ecdsa-sha2-nistp256', 'ssh-rsa']));
    expect(store.keyTypes('example.com', 2222)).toEqual(new Set(['ecdsa-sha2-nistp521']));
    expect(store.keyTypes('other.com', 22).size).toBe(0);
  });

  it('flags a same-type key change with the previous fingerprint', () => {
    const file = freshFile();
    const store = new KnownHostsStore(file, missing);
    const oldKey = makeKey();
    store.record('example.com', 22, oldKey);
    const newKey = makeKey();
    expect(store.verify('example.com', 22, newKey)).toEqual({ state: 'changed', previous: fingerprintSha256(oldKey) });
    // A different key *type* is first contact, not a change.
    expect(store.verify('example.com', 22, makeKey('ssh-rsa'))).toEqual({ state: 'unknown' });
  });

  it('replaces stale entries on record like ssh-keygen -R, keeping a .old backup', () => {
    const file = freshFile();
    const store = new KnownHostsStore(file, missing);
    const oldKey = makeKey();
    const newKey = makeKey();
    store.record('example.com', 22, oldKey);
    store.record('example.com', 22, newKey);
    const text = readFileSync(file, 'utf8');
    expect(text).not.toContain(oldKey.toString('base64'));
    expect(text).toContain(newKey.toString('base64'));
    expect(readFileSync(`${file}.old`, 'utf8')).toContain(oldKey.toString('base64'));
    expect(store.verify('example.com', 22, newKey)).toEqual({ state: 'ok' });
  });

  it('lets a @revoked line win after a trusting one, and from the global file', () => {
    const key = makeKey();
    const trusting = `prod.example ${hostKeyType(key)} ${key.toString('base64')}\n`;
    const revoked = `@revoked * ${hostKeyType(key)} ${key.toString('base64')}\n`;
    const file = freshFile();
    writeFileSync(file, `${trusting}${revoked}`);
    expect(new KnownHostsStore(file, missing).verify('prod.example', 22, key)).toEqual({ state: 'revoked' });

    const user = freshFile();
    const globalFile = freshFile();
    writeFileSync(user, trusting);
    writeFileSync(globalFile, revoked);
    expect(new KnownHostsStore(user, globalFile).verify('prod.example', 22, key)).toEqual({ state: 'revoked' });
  });

  it('honors @revoked markers', () => {
    const file = freshFile();
    const key = makeKey();
    writeFileSync(file, `@revoked example.com ${hostKeyType(key)} ${key.toString('base64')}\n`);
    const store = new KnownHostsStore(file, missing);
    expect(store.verify('example.com', 22, key)).toEqual({ state: 'revoked' });
  });

  it('records only a literal name, never one that adds patterns of its own', () => {
    const file = freshFile();
    const legit = makeKey();
    writeFileSync(file, `github.com ${hostKeyType(legit)} ${legit.toString('base64')}\n`);
    const store = new KnownHostsStore(file, missing);
    const attacker = makeKey();
    for (const host of ['lab-node,*', 'lab-node *', 'lab-node\n* ssh-ed25519 AAAA']) {
      expect(() => store.record(host, 22, attacker)).toThrow();
    }
    expect(readFileSync(file, 'utf8')).not.toContain('lab-node');
    expect(store.verify('prod.example', 2222, attacker)).toEqual({ state: 'unknown' });

    for (const host of ['core1.lab.example', '192.0.2.10', 'fe80::1%en0']) store.record(host, 22, attacker);
    expect(store.verify('fe80::1%en0', 22, attacker)).toEqual({ state: 'ok' });
  });

  it('consults the global file read-only', () => {
    const globalFile = freshFile();
    const key = makeKey();
    writeFileSync(globalFile, `corp.example.com ${hostKeyType(key)} ${key.toString('base64')}\n`);
    const store = new KnownHostsStore(freshFile(), globalFile);
    expect(store.verify('corp.example.com', 22, key)).toEqual({ state: 'ok' });
  });
});
