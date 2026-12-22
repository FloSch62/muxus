import type { ConfigForward, ForwardType } from '@muxus/shared';

export interface ForwardDraft {
  type: ForwardType;
  bindPort: string;
  targetHost: string;
  targetPort: string;
}

/** The form's fields for a rule, or for the next one to add. */
export function forwardDraft(rule?: ConfigForward): ForwardDraft {
  return {
    type: rule?.type ?? 'local',
    bindPort: rule?.bindPort.toString() ?? '',
    targetHost: rule?.targetHost ?? 'localhost',
    targetPort: rule?.targetPort?.toString() ?? '',
  };
}

/** Only ports count as typed: a destination host is always filled in, also right after a rule was added. */
export function forwardTyped({ type, bindPort, targetPort }: ForwardDraft): boolean {
  return bindPort !== '' || (type !== 'dynamic' && targetPort !== '');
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

/** Where a forward listens, on this computer or for a remote one on the server, as one types it. */
export function forwardAddress(f: Pick<ConfigForward, 'bindPort'>): string {
  return `127.0.0.1:${f.bindPort}`;
}

export function describeForward(f: Pick<ConfigForward, 'type' | 'bindPort' | 'targetHost' | 'targetPort'>): string {
  if (f.type === 'dynamic') return `SOCKS5 on ${forwardAddress(f)}`;
  if (f.type === 'local') return `${forwardAddress(f)} → ${f.targetHost}:${f.targetPort}`;
  return `remote :${f.bindPort} → ${f.targetHost}:${f.targetPort}`;
}

export const FORWARD_FLAG: Record<ForwardType, string> = { local: '-L', remote: '-R', dynamic: '-D' };
