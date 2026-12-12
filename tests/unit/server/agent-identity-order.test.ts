import { describe, expect, it } from 'vitest';
import {
  agentIdentityRank,
  orderAgentIdentities,
  type SshIdentity,
} from '../../../server/src/ssh/identity.js';

const string = (value: Buffer | string): Buffer => {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
};

const options = (names: string[]): Buffer =>
  string(Buffer.concat(names.map((name) => Buffer.concat([string(name), string('')]))));

const KEY_FIELDS: Record<string, number> = {
  'ssh-ed25519': 1,
  'ecdsa-sha2-nistp256': 2,
  'ssh-rsa': 2,
  'sk-ssh-ed25519': 2,
  'sk-ecdsa-sha2-nistp256': 3,
};

/** A certificate in wire format, with made-up key material and signature. */
function certificate(
  base: string,
  { critical = [], extensions = [] }: { critical?: string[]; extensions?: string[] } = {},
): SshIdentity {
  const type = `${base}-cert-v01@openssh.com`;
  const fixed = (bytes: number) => Buffer.alloc(bytes, 1);
  const blob = Buffer.concat([
    string(type),
    string(fixed(32)), // nonce
    ...Array.from({ length: KEY_FIELDS[base]! }, () => string(fixed(32))),
    fixed(8), // serial
    Buffer.from([0, 0, 0, 1]), // user certificate
    string('key-id'),
    string(string('alice')),
    Buffer.alloc(8),
    Buffer.alloc(8, 0xff),
    options(critical),
    options(extensions),
    string(''), // reserved
    string(string('ssh-ed25519')),
    string(fixed(64)),
  ]);
  return { type, blob, comment: `${base} certificate` };
}

const plain = (type: string, comment: string): SshIdentity => ({
  type,
  blob: Buffer.concat([string(type), string(Buffer.alloc(32, 2))]),
  comment,
});

describe('the order agent identities are offered in', () => {
  it('puts a certificate ahead of the plain keys listed before it', () => {
    const ed25519 = plain('ssh-ed25519', 'ed25519');
    const rsa = plain('ssh-rsa', 'rsa');
    const cert = certificate('ecdsa-sha2-nistp256');
    expect(orderAgentIdentities([ed25519, rsa, cert])).toEqual([cert, ed25519, rsa]);
  });

  it('keeps the agent order within certificates and within plain keys', () => {
    const keys = [plain('ssh-ed25519', 'a'), plain('ssh-rsa', 'b')];
    const certs = [certificate('ssh-ed25519'), certificate('ssh-rsa')];
    expect(orderAgentIdentities([keys[0]!, certs[0]!, keys[1]!, certs[1]!])).toEqual([...certs, ...keys]);
  });

  it('ranks security key certificates by touch and PIN, like OpenSSH', () => {
    expect(agentIdentityRank(certificate('sk-ssh-ed25519', {
      extensions: ['permit-pty', 'no-touch-required'],
    }))).toBe(0);
    expect(agentIdentityRank(certificate('sk-ecdsa-sha2-nistp256'))).toBe(1);
    expect(agentIdentityRank(certificate('sk-ecdsa-sha2-nistp256', { critical: ['verify-required'] }))).toBe(2);
    // A PIN outweighs the missing touch.
    expect(agentIdentityRank(certificate('sk-ssh-ed25519', {
      critical: ['verify-required'],
      extensions: ['no-touch-required'],
    }))).toBe(2);
    // The options only count for security keys.
    expect(agentIdentityRank(certificate('ssh-ed25519', { extensions: ['no-touch-required'] }))).toBe(1);
    expect(agentIdentityRank(plain('sk-ssh-ed25519@openssh.com', 'plain security key'))).toBe(3);
  });

  it('still counts a certificate it cannot read as a certificate', () => {
    const type = 'sk-ssh-ed25519-cert-v01@openssh.com';
    expect(agentIdentityRank({ type, blob: string(type) })).toBe(1);
  });
});
