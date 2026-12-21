import type { AppWindowLaunch } from '@muxus/shared';
import { isWebUrl } from './web-url.js';

function bounded(value: unknown, max = 200): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function optionalInteger(value: unknown, max: number): boolean {
  return value === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max);
}

// The desktop accepts launches before the server fills in transport defaults.
// Check the fields used for launch here and preserve the original profile.
function validProfile(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const profile = value as Record<string, unknown>;
  if (profile.kind === 'local') {
    return (profile.shell === undefined || typeof profile.shell === 'string') &&
      (profile.cwd === undefined || typeof profile.cwd === 'string');
  }
  if (profile.kind === 'ssh') return bounded(profile.target, 500);
  if (profile.profileId !== undefined && !bounded(profile.profileId)) return false;
  switch (profile.kind) {
    case 'telnet':
    case 'rdp':
    case 'vnc':
    case 'gnmi':
    case 'netconf':
      return bounded(profile.host, 253) && optionalInteger(profile.port, 65_535);
    case 'web':
      return bounded(profile.url, 4096) && isWebUrl(profile.url);
    case 'serial':
      return bounded(profile.path, 4096) &&
        optionalInteger(profile.baudRate, 12_000_000) &&
        (profile.dataBits === undefined || [5, 6, 7, 8].includes(profile.dataBits as number)) &&
        (profile.stopBits === undefined || [1, 1.5, 2].includes(profile.stopBits as number)) &&
        (profile.parity === undefined ||
          ['none', 'even', 'odd', 'mark', 'space'].includes(profile.parity as string)) &&
        (profile.flowControl === undefined ||
          ['none', 'hardware', 'software'].includes(profile.flowControl as string));
    default:
      return false;
  }
}

export function parseWindowLaunch(value: unknown): AppWindowLaunch | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const launch = value as Record<string, unknown>;
  if (launch.kind === 'settings') {
    const { section, item } = launch;
    if (section !== undefined && !bounded(section, 64)) return undefined;
    if (item !== undefined && !bounded(item)) return undefined;
    return {
      kind: 'settings',
      ...(section === undefined ? {} : { section }),
      ...(item === undefined ? {} : { item }),
    };
  }
  if (typeof launch.title !== 'string' || launch.title.length > 500) return undefined;
  switch (launch.kind) {
    case 'workspace':
      if (!bounded(launch.title) || (launch.workspaceId !== undefined && !bounded(launch.workspaceId))) return undefined;
      break;
    case 'session':
      if (!validProfile(launch.profile)) return undefined;
      break;
    case 'tab-transfer':
      if (!bounded(launch.transferId)) return undefined;
      break;
    case 'sftp':
      if (!bounded(launch.connId)) return undefined;
      if (launch.path !== undefined && (typeof launch.path !== 'string' || launch.path.length > 4096)) return undefined;
      break;
    default:
      return undefined;
  }
  return value as AppWindowLaunch;
}
