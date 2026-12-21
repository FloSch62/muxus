import { describe, expect, it } from 'vitest';
import { memoryDatabase } from './memory-database.js';

describe('profile metadata across host sources', () => {
  it('keeps distinct display name and jump route semantics when a patch is shared', () => {
    const db = memoryDatabase();
    const saved = db.saveSavedHostProfile({
      name: 'Router',
      profile: { kind: 'ssh', target: 'router.example', useConfig: false },
    });
    const settings = {
      displayName: 'Edge',
      color: '#123456',
      proxyJumpFallbacks: [['jump']],
      pasteLineDelayMs: 0,
      consoleCompatibility: true,
      sourceControl: false,
      discoverEnvironments: true,
    };
    db.updateOpenSshMetadata('router', settings);
    db.updateSavedHostMetadata(saved.id, settings);
    const clear = { displayName: null, color: null, discoverEnvironments: null };
    const alias = db.updateOpenSshMetadata('router', clear);
    const updated = db.updateSavedHostMetadata(saved.id, clear);

    expect(alias.displayName).toBeUndefined();
    expect(alias.proxyJumpFallbacks).toEqual([['jump']]);
    expect(alias).not.toHaveProperty('sharedSourceId');
    expect(updated.name).toBe('Edge');
    expect(updated.metadata).not.toHaveProperty('displayName');
    expect(updated.metadata).not.toHaveProperty('proxyJumpFallbacks');
    for (const metadata of [alias, updated.metadata]) {
      expect(metadata.color).toBeUndefined();
      expect(metadata).not.toHaveProperty('discoverEnvironments');
      expect(metadata).toMatchObject({
        pasteLineDelayMs: 0,
        consoleCompatibility: true,
        sourceControl: false,
      });
    }
  });

  it('returns the requested order, skipping absent and repeated aliases in small and large reads', () => {
    const db = memoryDatabase();
    const names = Array.from({ length: 100 }, (_, i) => `router-${i}`);
    for (const name of names) db.updateOpenSshMetadata(name, { group: 'Lab' });

    const all = db.openSshMetadata();
    for (const subset of [[], names.slice(0, 3), names]) {
      const expected = [...subset].reverse().map((name) => [name, all.get(name)]);
      const requested = [...subset].reverse().concat('missing', subset);
      expect([...db.openSshMetadata(requested)]).toStrictEqual(expected);
    }
  });

  it('rolls back both lazily created metadata and earlier writes after a failed reorder', () => {
    const db = memoryDatabase();
    const before = db.updateOpenSshMetadata('original', { group: 'Lab' });
    expect(() => db.reorderManagedHosts([
      { kind: 'ssh', alias: 'temporary' },
      { kind: 'ssh', alias: 'original' },
      { kind: 'profile', id: 'missing' },
    ])).toThrow(/saved host not found/);
    expect([...db.openSshMetadata()]).toStrictEqual([['original', before]]);
    db.reorderManagedHosts([{ kind: 'ssh', alias: 'original' }]);
    expect(db.openSshMetadata().get('original')?.sortOrder).toBe(0);
  });
});
