import { describe, expect, it } from 'vitest';
import type { TunnelRecord } from '@muxus/shared';
import {
  customDraft,
  customSshOptions,
  tunnelJumpProblem,
  tunnelKeyProblem,
} from '../../../client/src/components/TunnelEditorDialog.js';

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
