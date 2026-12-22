import type { ConnectIo } from './connection-types.js';

/** `io` for the sign-in to a jump host, whose questions name where the connection is going. */
export function jumpHostIo(io: ConnectIo, destination: string): ConnectIo {
  return {
    ...io,
    // A question without a host, such as the vault's, is not the jump host's.
    prompt: (info) => io.prompt(info.host ? { ...info, destination } : info),
    hostKey: (challenge) => io.hostKey({ ...challenge, destination }),
  };
}
