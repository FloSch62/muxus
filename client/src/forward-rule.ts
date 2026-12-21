import type { ConfigForward, ForwardType } from '@muxus/shared';

export interface ForwardDraft {
  type: ForwardType;
  bindPort: string;
  targetHost: string;
  targetPort: string;
}

export function portOk(value: string): boolean {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port < 65536;
}

/** A SOCKS proxy has no fixed destination, even if the user previously filled one in. */
export function forwardRule({ type, bindPort, targetHost, targetPort }: ForwardDraft): ConfigForward | null {
  if (!portOk(bindPort)) return null;
  if (type === 'dynamic') return { type, bindPort: Number(bindPort) };
  if (!targetHost.trim() || !portOk(targetPort)) return null;
  return { type, bindPort: Number(bindPort), targetHost: targetHost.trim(), targetPort: Number(targetPort) };
}

export function describeForward(f: Pick<ConfigForward, 'type' | 'bindPort' | 'targetHost' | 'targetPort'>): string {
  if (f.type === 'dynamic') return `SOCKS5 on 127.0.0.1:${f.bindPort}`;
  if (f.type === 'local') return `127.0.0.1:${f.bindPort} → ${f.targetHost}:${f.targetPort}`;
  return `remote :${f.bindPort} → ${f.targetHost}:${f.targetPort}`;
}

export const FORWARD_FLAG: Record<ForwardType, string> = { local: '-L', remote: '-R', dynamic: '-D' };
