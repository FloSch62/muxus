import type { AppWindowLaunch } from '@muxus/shared';
import { MAX_BREAK_DURATION_MS } from '@muxus/shared';
import { authToken } from './api/http.js';

const LAUNCH_FRAGMENT_KEY = 'launch';

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decodeBase64Url(value: string): string {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

export function isAppWindowLaunch(value: unknown): value is AppWindowLaunch {
  if (!value || typeof value !== 'object') return false;
  const launch = value as Record<string, unknown>;
  if (launch.kind === 'workspace') {
    return (
      typeof launch.title === 'string' &&
      launch.title.length > 0 &&
      launch.title.length <= 200 &&
      (launch.workspaceId === undefined ||
        (typeof launch.workspaceId === 'string' &&
          launch.workspaceId.length > 0 &&
          launch.workspaceId.length <= 200))
    );
  }
  if (launch.kind === 'session') {
    if (typeof launch.title !== 'string' || !launch.profile || typeof launch.profile !== 'object') {
      return false;
    }
    if (launch.autoTitle !== undefined && typeof launch.autoTitle !== 'string') return false;
    const profile = launch.profile as Record<string, unknown>;
    return isSessionProfile(profile);
  }
  if (launch.kind === 'tab-transfer') {
    return (
      typeof launch.transferId === 'string' &&
      launch.transferId.length > 0 &&
      launch.transferId.length <= 200 &&
      typeof launch.title === 'string' &&
      launch.title.length <= 500
    );
  }
  if (launch.kind === 'settings') {
    return (
      (launch.section === undefined ||
        (typeof launch.section === 'string' &&
          launch.section.length > 0 &&
          launch.section.length <= 64)) &&
      (launch.item === undefined ||
        (typeof launch.item === 'string' && launch.item.length > 0 && launch.item.length <= 200))
    );
  }
  return (
    launch.kind === 'sftp' &&
    typeof launch.connId === 'string' &&
    launch.connId.length > 0 &&
    typeof launch.title === 'string' &&
    (launch.path === undefined || typeof launch.path === 'string')
  );
}

function isSessionProfile(profile: Record<string, unknown>): boolean {
  if (profile.kind === 'local') {
    return (
      optionalBoundedString(profile.shell, 4096) &&
      optionalBoundedString(profile.cwd, 4096) &&
      optionalBoundedString(profile.startupCommand, 32_768) &&
      (profile.args === undefined ||
        (Array.isArray(profile.args) &&
          profile.args.length <= 64 &&
          profile.args.every((arg) => typeof arg === 'string' && arg.length <= 4096)))
    );
  }
  if (profile.kind === 'ssh') {
    return typeof profile.target === 'string' && profile.target.length > 0;
  }
  if (profile.kind === 'telnet') {
    return (
      validProfileId(profile.profileId) &&
      typeof profile.host === 'string' &&
      profile.host.length > 0 &&
      (profile.port === undefined || validPort(profile.port))
    );
  }
  if (profile.kind === 'rdp' || profile.kind === 'vnc' || profile.kind === 'gnmi' || profile.kind === 'netconf') {
    const gateway = profile.sshGateway as Record<string, unknown> | undefined;
    return (
      validProfileId(profile.profileId) &&
      typeof profile.host === 'string' &&
      profile.host.length > 0 &&
      profile.host.length <= 253 &&
      (profile.port === undefined || validPort(profile.port)) &&
      optionalBoundedString(profile.username, 256) &&
      optionalBoundedString(profile.domain, 256) &&
      (gateway === undefined ||
        (typeof gateway === 'object' &&
          gateway !== null &&
          typeof gateway.target === 'string' &&
          gateway.target.length > 0 &&
          gateway.target.length <= 500 &&
          validProfileId(gateway.profileId)))
    );
  }
  if (profile.kind === 'web') {
    return (
      validProfileId(profile.profileId) &&
      typeof profile.url === 'string' &&
      profile.url.length <= 4096 &&
      /^https?:\/\/[^\s/]+/i.test(profile.url)
    );
  }
  if (profile.kind !== 'serial' || typeof profile.path !== 'string' || !profile.path) {
    return false;
  }
  return (
    validProfileId(profile.profileId) &&
    (profile.baudRate === undefined ||
      (typeof profile.baudRate === 'number' &&
        Number.isInteger(profile.baudRate) &&
        profile.baudRate >= 1 &&
        profile.baudRate <= 12_000_000)) &&
    (profile.dataBits === undefined || [5, 6, 7, 8].includes(profile.dataBits as number)) &&
    (profile.stopBits === undefined || [1, 1.5, 2].includes(profile.stopBits as number)) &&
    (profile.parity === undefined ||
      ['none', 'even', 'odd', 'mark', 'space'].includes(profile.parity as string)) &&
    (profile.flowControl === undefined ||
      ['none', 'hardware', 'software'].includes(profile.flowControl as string)) &&
    (profile.breakDurationMs === undefined ||
      (typeof profile.breakDurationMs === 'number' &&
        Number.isInteger(profile.breakDurationMs) &&
        profile.breakDurationMs >= 1 &&
        profile.breakDurationMs <= MAX_BREAK_DURATION_MS))
  );
}

function optionalBoundedString(value: unknown, maxLength: number): boolean {
  return value === undefined || (typeof value === 'string' && value.length <= maxLength);
}

function validPort(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65_535;
}

function validProfileId(value: unknown): boolean {
  return (
    value === undefined ||
    (typeof value === 'string' && value.length >= 1 && value.length <= 200)
  );
}

export function encodeAppWindowLaunch(launch: AppWindowLaunch): string {
  return encodeBase64Url(JSON.stringify(launch));
}

export function decodeAppWindowLaunch(value: string): AppWindowLaunch | undefined {
  try {
    const parsed: unknown = JSON.parse(decodeBase64Url(value));
    return isAppWindowLaunch(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Consume the one-shot launch payload supplied by Electron or a browser URL. */
export function consumeAppWindowLaunch(): AppWindowLaunch | undefined {
  if (window.muxusDesktop?.windowLaunch) return window.muxusDesktop.windowLaunch;

  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.startsWith('#') ? url.hash.slice(1) : url.hash);
  const encoded = fragment.get(LAUNCH_FRAGMENT_KEY);
  if (!encoded) return undefined;

  fragment.delete(LAUNCH_FRAGMENT_KEY);
  const nextFragment = fragment.toString();
  url.hash = nextFragment ? `#${nextFragment}` : '';
  window.history.replaceState({}, '', url.toString());
  return decodeAppWindowLaunch(encoded);
}

/** Ask the desktop shell for a native window, with a same-origin browser fallback. */
export function openAppWindow(launch: AppWindowLaunch): void {
  if (window.muxusDesktop) {
    window.muxusDesktop.openWindow(launch);
    return;
  }

  const url = new URL(window.location.href);
  url.search = '';
  const fragment = new URLSearchParams();
  fragment.set(LAUNCH_FRAGMENT_KEY, encodeAppWindowLaunch(launch));
  const token = authToken();
  if (token) fragment.set('token', token);
  url.hash = fragment.toString();
  window.open(url.toString(), '_blank', 'noopener');
}

/**
 * The desktop app shows settings in a window of its own, which the user can
 * move anywhere, even onto another display. False where there is no such
 * window (a regular browser), so the caller opens the settings dialog instead.
 */
export function openSettingsWindow(target?: { section: string; item?: string }): boolean {
  const desktop = typeof window === 'undefined' ? undefined : window.muxusDesktop;
  if (!desktop) return false;
  desktop.openWindow({
    kind: 'settings',
    ...(target ? { section: target.section } : {}),
    ...(target?.item ? { item: target.item } : {}),
  });
  return true;
}
