/**
 * A public key or certificate as it is offered to a server: its SSH type
 * name and its wire-format blob. Agents list these; a private half that can
 * sign for one may be a key file, an agent or a security key.
 */
export interface SshIdentity {
  /** e.g. ssh-ed25519, ssh-rsa-cert-v01@openssh.com, sk-ssh-ed25519@openssh.com. */
  type: string;
  blob: Buffer;
  comment?: string;
}

/** The type name a wire-format blob starts with; undefined when it has none. */
export function blobType(blob: Buffer): string | undefined {
  if (blob.length < 4) return undefined;
  const end = 4 + blob.readUInt32BE(0);
  if (end > blob.length || end === 4) return undefined;
  return blob.toString('latin1', 4, end);
}

export function identityFromBlob(blob: Buffer, comment?: string): SshIdentity | undefined {
  const type = blobType(blob);
  return type ? { type, blob, ...(comment ? { comment } : {}) } : undefined;
}

const USABLE_TYPE_RE =
  /^(?:ssh-(?:rsa|dss|ed25519)|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519|sk-ecdsa-sha2-nistp256)(?:-cert-v01)?(?:@openssh\.com)?$/;

/** Whether the SSH engine can offer an identity of this type to a server. */
export function isUsableIdentityType(type: string): boolean {
  return USABLE_TYPE_RE.test(type);
}

/** How an identity's private half is reached for the login: list what it holds, and sign. */
export interface SshAgent {
  identities(): Promise<SshIdentity[]>;
  /** The SSH signature blob for `data`; `hash` picks the RSA signature variant. */
  sign(identity: SshIdentity, data: Buffer, options?: SigningOptions): Promise<Buffer>;
}

export interface SigningOptions {
  hash?: 'sha256' | 'sha512';
}

/** Public fields a certificate carries between its nonce and its serial, by base type. */
const CERTIFICATE_KEY_FIELDS: Record<string, number> = {
  'ssh-rsa': 2,
  'ssh-dss': 4,
  'ssh-ed25519': 1,
  'ecdsa-sha2-nistp256': 2,
  'ecdsa-sha2-nistp384': 2,
  'ecdsa-sha2-nistp521': 2,
  'sk-ssh-ed25519@openssh.com': 2,
  'sk-ecdsa-sha2-nistp256@openssh.com': 3,
};

function certificateBaseType(type: string): string | undefined {
  const match = /^(.+)-cert-v0[01]@openssh\.com$/.exec(type);
  if (!match) return undefined;
  return match[1]!.startsWith('sk-') ? `${match[1]}@openssh.com` : match[1];
}

/** Names in a certificate's critical options and extensions; undefined when the blob does not parse. */
function certificateOptionNames(
  blob: Buffer,
  baseType: string,
): { critical: string[]; extensions: string[] } | undefined {
  const fields = CERTIFICATE_KEY_FIELDS[baseType];
  if (fields === undefined) return undefined;
  let offset = 0;
  const skip = (): Buffer | undefined => {
    if (offset + 4 > blob.length) return undefined;
    const end = offset + 4 + blob.readUInt32BE(offset);
    if (end > blob.length) return undefined;
    const value = blob.subarray(offset + 4, end);
    offset = end;
    return value;
  };
  // type, nonce, the key's public fields
  for (let i = 0; i < 2 + fields; i++) if (!skip()) return undefined;
  offset += 8 + 4; // serial, certificate type
  if (!skip() || !skip()) return undefined; // key id, principals
  offset += 16; // valid after, valid before
  const critical = skip();
  const extensions = critical && skip();
  if (!critical || !extensions) return undefined;
  const names = (options: Buffer): string[] => {
    const list: string[] = [];
    let at = 0;
    while (at + 4 <= options.length) {
      const nameEnd = at + 4 + options.readUInt32BE(at);
      if (nameEnd + 4 > options.length) break;
      const dataEnd = nameEnd + 4 + options.readUInt32BE(nameEnd);
      if (dataEnd > options.length) break;
      list.push(options.toString('utf8', at + 4, nameEnd));
      at = dataEnd;
    }
    return list;
  };
  return { critical: names(critical), extensions: names(extensions) };
}

/**
 * Where OpenSSH puts an agent identity in its offers; lower goes first.
 * Certificates come before plain keys; among security key certificates, one
 * that needs no touch comes first and one that needs a PIN comes last.
 */
export function agentIdentityRank(identity: SshIdentity): number {
  const baseType = certificateBaseType(identity.type);
  if (!baseType) return 3;
  if (!baseType.startsWith('sk-')) return 1;
  const options = certificateOptionNames(identity.blob, baseType);
  if (options?.critical.includes('verify-required')) return 2;
  if (options?.extensions.includes('no-touch-required')) return 0;
  return 1;
}

/**
 * The identities of an agent in the order OpenSSH offers them: by
 * {@link agentIdentityRank}, each rank in the agent's own order. A server with
 * a low MaxAuthTries then still sees the certificate it trusts.
 */
export function orderAgentIdentities(identities: readonly SshIdentity[]): SshIdentity[] {
  return identities
    .map((identity, index) => ({ identity, index, rank: agentIdentityRank(identity) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ identity }) => identity);
}
