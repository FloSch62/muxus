import { describe, expect, it } from 'vitest';
import type { TunnelRecord } from '@muxus/shared';
import {
  customDraft,
  customSshOptions,
  tunnelDraftChanged,
  tunnelJumpProblem,
  tunnelKeyProblem,
  type TunnelDraft,
} from '../../../client/src/components/TunnelEditorDialog.js';
import { forwardDraft } from '../../../client/src/forward-rule.js';

const tunnel = {
  id: 'db',
  target: 'db.example',
  sshOptions: { user: 'deploy', proxyJump: ['jump@bastion', 'edge'] },
  type: 'local',
  bindPort: 5432,
  targetHost: 'localhost',
  targetPort: 5432,
  autoStart: false,
  autoReconnect: false,
} as TunnelRecord;

describe('the jump hosts of a persistent tunnel', () => {
  const saved = customDraft(tunnel, undefined);

  it('opens a saved tunnel on the route it has', () => {
    expect(saved.routeMode).toBe('jump');
    expect(customSshOptions(saved)).toMatchObject(tunnel.sshOptions!);
    expect(customDraft({ ...tunnel, sshOptions: {} }, undefined).routeMode).toBe('direct');
  });

  it('drops them for a direct connection', () => {
    expect(customSshOptions({ ...saved, routeMode: 'direct' }).proxyJump).toBeUndefined();
  });

  it('waits for a host that was typed but not added, and for one at all', () => {
    expect(tunnelJumpProblem(saved)).toBeUndefined();
    expect(tunnelJumpProblem({ ...saved, pendingJump: 'jump@10.0.0.1' })).toBe('Add or clear the jump host you typed');
    expect(tunnelJumpProblem({ ...saved, proxyJump: [] })).toBe('Add a jump host');
    expect(tunnelJumpProblem({ ...saved, routeMode: 'direct', pendingJump: 'jump@10.0.0.1' })).toBeUndefined();
  });
});

describe('the key files of a persistent tunnel', () => {
  const saved = customDraft({ ...tunnel, sshOptions: { identityFiles: ['~/.ssh/id_db'] } }, undefined);

  it('waits for a file that was typed but not added, and for one at all', () => {
    expect(tunnelKeyProblem(saved)).toBeUndefined();
    expect(tunnelKeyProblem({ ...saved, pendingKey: '~/.ssh/id_new' })).toBe('Add or clear the key file you typed');
    expect(tunnelKeyProblem({ ...saved, identityFiles: [] })).toBe('Select a key file');
    expect(tunnelKeyProblem({ ...saved, authMode: 'default', pendingKey: '~/.ssh/id_new' })).toBeUndefined();
  });
});

describe('closing the tunnel editor', () => {
  const opened: TunnelDraft = {
    rule: forwardDraft(tunnel),
    name: '',
    mode: 'host',
    hostTarget: 'web',
    custom: customDraft(undefined, 'web'),
    autoStart: false,
    autoReconnect: false,
  };

  it('loses nothing while the fields say what they did', () => {
    expect(tunnelDraftChanged(opened, opened)).toBe(false);
    expect(tunnelDraftChanged({ ...opened, name: 'x' }, { ...opened, name: 'x' })).toBe(false);
    expect(tunnelDraftChanged({ ...opened, hostTarget: 'web ' }, opened)).toBe(false);
  });

  it('loses a port, a name, a host or a switch', () => {
    expect(tunnelDraftChanged({ ...opened, rule: { ...opened.rule, bindPort: '8080' } }, opened)).toBe(true);
    expect(tunnelDraftChanged({ ...opened, name: 'db' }, opened)).toBe(true);
    expect(tunnelDraftChanged({ ...opened, hostTarget: 'db' }, opened)).toBe(true);
    expect(tunnelDraftChanged({ ...opened, autoStart: true }, opened)).toBe(true);
  });

  it('counts only the connection that is chosen', () => {
    const typed = { ...opened, custom: { ...opened.custom, user: 'ops' } };
    expect(tunnelDraftChanged(typed, opened)).toBe(false);
    const custom = { ...opened, mode: 'custom' as const };
    expect(tunnelDraftChanged({ ...typed, mode: 'custom' }, custom)).toBe(true);
    expect(tunnelDraftChanged({ ...custom, hostTarget: 'db' }, custom)).toBe(false);
  });
});
