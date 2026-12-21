import { describe, expect, it } from 'vitest';
import { parseWindowLaunch } from '../../../electron/src/window-launch.js';

const session = (profile: unknown) => ({ kind: 'session', title: '', profile });

describe('window launch requests', () => {
  it.each(['telnet', 'rdp', 'vnc', 'gnmi', 'netconf'])('keeps %s options and lets the server default the port', (kind) => {
    const profile = { kind, host: 'switch', profileId: 'managed' };
    const request = session(profile);
    expect(parseWindowLaunch(request)).toEqual(request);
    for (const port of [1, 65535]) {
      const explicit = session({ ...profile, port });
      expect(parseWindowLaunch(explicit)).toEqual(explicit);
    }
    for (const port of [0, 0.1, 65536, '22', null]) {
      expect(parseWindowLaunch(session({ ...profile, port }))).toBeUndefined();
    }
    expect(parseWindowLaunch(session({ ...profile, host: '' }))).toBeUndefined();
    expect(parseWindowLaunch(session({ ...profile, profileId: '' }))).toBeUndefined();
  });

  it('keeps transport-specific settings and rejects malformed profiles', () => {
    for (const profile of [
      { kind: 'local', cwd: '/tmp', args: ['--login'] },
      { kind: 'ssh', target: 'lab', forwardX11: true },
      { kind: 'serial', path: 'COM4', stopBits: 1.5 },
      { kind: 'web', url: 'https://switch/', openInBrowser: true },
    ]) expect(parseWindowLaunch(session(profile))).toEqual(session(profile));
    for (const profile of [
      { kind: 'local', shell: 1 },
      { kind: 'ssh', target: '' },
      { kind: 'serial', path: 'COM4', dataBits: 9 },
      { kind: 'web', url: 'file:///path' },
      { kind: 'unknown' },
      null,
    ]) expect(parseWindowLaunch(session(profile))).toBeUndefined();
  });

  it('keeps window identifiers bounded and only forwards settings navigation fields', () => {
    const settings = { kind: 'settings', section: 'terminal', item: 'font' };
    expect(parseWindowLaunch({ ...settings, extra: true })).toEqual(settings);
    expect(parseWindowLaunch({ ...settings, item: '' })).toBeUndefined();
    for (const launch of [
      { kind: 'tab-transfer', transferId: 'token' },
      { kind: 'workspace', workspaceId: 'abc' },
      { kind: 'sftp', connId: 'conn', path: '/etc' },
    ]) {
      const request = { ...launch, title: 'work' };
      expect(parseWindowLaunch(request)).toEqual(request);
      expect(parseWindowLaunch({ ...launch, title: 'x'.repeat(501) })).toBeUndefined();
    }
    expect(parseWindowLaunch({ kind: 'workspace', title: '' })).toBeUndefined();
    expect(parseWindowLaunch({ kind: 'tab-transfer', title: '', transferId: '' })).toBeUndefined();
    expect(parseWindowLaunch({ kind: 'sftp', title: '', connId: 'x', path: 0 })).toBeUndefined();
  });
});
