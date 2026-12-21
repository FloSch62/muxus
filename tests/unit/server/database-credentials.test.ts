import { memoryDatabase } from './memory-database.js';
import { describe, expect, it } from 'vitest';
import { WorkspaceLockedError, assertSecretFree } from '../../../server/src/persistence/database.js';

describe('credential and workspace safety', () => {
  it('rolls back a new credential reference when encryption fails', () => {
    const database = memoryDatabase();
    const input = {
      provider: 'muxus-master-vault',
      service: 'muxus/ssh-password/v1',
      account: 'failed-encryption',
      label: 'Failed encryption',
    };
    let rolledBackId = '';

    expect(() =>
      database!.upsertEncryptedCredentialAtomically(input, (ref) => {
        rolledBackId = ref.id;
        throw new Error('sealing failed');
      }),
    ).toThrow('sealing failed');

    const next = database.upsertCredentialRef(input);
    expect(next.id).not.toBe(rolledBackId);
  });

  it('stores only a credential reference alongside native profile data', () => {
    const database = memoryDatabase();
    const credential = database.upsertCredentialRef({
      provider: 'os-keychain',
      service: 'muxus/ssh',
      account: 'alice@example.com',
      label: 'Production SSH',
    });

    expect(() =>
      database!.createNativeConnection({
        kind: 'ssh',
        name: 'Production',
        config: { host: 'example.com', identityFile: '/home/alice/.ssh/id_ed25519' },
        credentialRefId: credential.id,
      }),
    ).not.toThrow();
  });

  it('rejects secrets anywhere in persisted profile or workspace JSON', () => {
    const database = memoryDatabase();
    expect(() => assertSecretFree({ nested: { password: 'hunter2' } })).toThrow(/password vault/);
    expect(() => assertSecretFree({ auth: { privateKeyPem: '-----BEGIN PRIVATE KEY-----' } })).toThrow(
      /password vault/,
    );
    expect(() => assertSecretFree({ auth: { api_token_value: 'secret' } })).toThrow(/password vault/);
    expect(() =>
      assertSecretFree({
        auth: {
          privateKeyPath: '/home/alice/.ssh/id_ed25519',
          passwordCredentialRefId: 'credential-1',
        },
      }),
    ).not.toThrow();
    expect(() => assertSecretFree({ passwordOnly: true })).not.toThrow();
    expect(() =>
      database!.createNativeConnection({
        kind: 'ssh',
        name: 'Unsafe',
        config: { auth: { passphrase: 'secret' } },
      }),
    ).toThrow(/password vault/);
    expect(() =>
      database!.saveWorkspace({
        name: 'Unsafe',
        layout: { pane: { token: 'secret' } },
      }),
    ).toThrow(/password vault/);
  });

  it('round-trips a secret-free recoverable workspace layout', () => {
    const database = memoryDatabase();
    const saved = database.saveWorkspace({
      name: 'Daily work',
      multiExecGroups: [
        { id: 'prod', name: 'Production', tabIds: ['tab-a', 'tab-b'] },
      ],
      layout: {
        version: 1,
        root: {
          type: 'split',
          direction: 'horizontal',
          ratio: 0.5,
          children: [
            { type: 'terminal', profileRef: 'profile-a', cwdHint: '/srv/app' },
            { type: 'sftp', profileRef: 'profile-a', path: '/var/log' },
          ],
        },
      },
    });

    expect(database.workspace(saved.id)).toEqual(saved);
    expect(saved).toMatchObject({
      isLocked: false,
      isStartup: false,
      multiExecGroups: [
        { id: 'prod', name: 'Production', tabIds: ['tab-a', 'tab-b'] },
      ],
    });
  });

  it('renames, opens, and selects exactly one startup workspace', () => {
    const database = memoryDatabase();
    const first = database.saveWorkspace({ name: 'First', layout: { version: 1, root: null } });
    const second = database.saveWorkspace({ name: 'Second', layout: { version: 1, root: null } });

    expect(database.renameWorkspace(first.id, 'Daily')).toMatchObject({ name: 'Daily' });
    expect(database.openWorkspace(first.id)?.lastOpenedAt).toBeDefined();
    expect(database.setStartupWorkspace(first.id)).toMatchObject({ id: first.id, isStartup: true });
    expect(database.setStartupWorkspace(second.id)).toMatchObject({ id: second.id, isStartup: true });
    expect(database.workspace(first.id)?.isStartup).toBe(false);
    expect(database.startupWorkspace()?.id).toBe(second.id);
    expect(database.listWorkspaceSummaries().filter((workspace) => workspace.isStartup)).toHaveLength(1);
    expect(database.setStartupWorkspace(null)).toBeUndefined();
    expect(database.startupWorkspace()).toBeUndefined();
  });

  it('locks and unlocks a workspace without changing its layout', () => {
    const database = memoryDatabase();
    const saved = database.saveWorkspace({
      name: 'Stable startup',
      layout: { version: 1, root: null },
    });

    expect(database.setWorkspaceLocked(saved.id, true)).toMatchObject({
      id: saved.id,
      isLocked: true,
      layout: saved.layout,
    });
    expect(database.listWorkspaceSummaries()).toEqual([
      expect.objectContaining({ id: saved.id, isLocked: true }),
    ]);
    expect(() =>
      database!.saveWorkspace({
        id: saved.id,
        name: saved.name,
        layout: { version: 1, root: { id: 'unexpected' } },
      }),
    ).toThrow(WorkspaceLockedError);
    expect(database.workspace(saved.id)?.layout).toEqual(saved.layout);

    const explicitlySaved = database.saveWorkspace(
      {
        id: saved.id,
        name: saved.name,
        layout: { version: 1, root: { id: 'explicit' } },
      },
      true,
    );
    expect(explicitlySaved).toMatchObject({
      id: saved.id,
      isLocked: true,
      layout: { version: 1, root: { id: 'explicit' } },
    });
    expect(database.setWorkspaceLocked(saved.id, false)).toMatchObject({
      id: saved.id,
      isLocked: false,
    });
  });
});
