import { afterEach, describe, expect, it, vi } from 'vitest';

async function load(muxusDesktop: object | undefined) {
  vi.resetModules();
  vi.stubGlobal('window', { muxusDesktop });
  const { keyCommand } = await import('../../../client/src/keymap/commands.js');
  const { buildActionResults } = await import('../../../client/src/components/quick-launcher-results.js');
  const { useToastStore } = await import('../../../client/src/state/toast.js');
  return {
    command: keyCommand('app.always-on-top'),
    toast: () => useToastStore.getState().toast?.message,
    result: () =>
      buildActionResults({
        activeFiles: false,
        activeLine: 'none',
        activeBreak: false,
        activeSpecialKeys: undefined,
        activeSystemOpenSsh: false,
        activeEditor: false,
        sourceControl: true,
        editingHost: false,
        keybindings: {},
        liveCount: 0,
      } as unknown as Parameters<typeof buildActionResults>[0]).find(({ id }) => id === 'keymap:app.always-on-top'),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('the always on top command', () => {
  it('is left out where the window cannot stay on top', async () => {
    for (const desktop of [undefined, { platform: 'linux' }]) {
      const { command, result } = await load(desktop);
      expect(command).toBeUndefined();
      expect(result()).toBeUndefined();
    }
  });

  it('turns it on and off, says so, and shows in the launcher that it is on', async () => {
    let on = false;
    const { command, toast, result } = await load({
      platform: 'win32',
      isAlwaysOnTop: () => on,
      setAlwaysOnTop: (next: boolean) => (on = next),
    });
    expect(command?.defaultChords).toEqual([]);
    expect(result()?.detail).toBe('Application');
    expect(command?.run()).toBe(true);
    expect(on).toBe(true);
    expect(toast()).toBe('This window now stays on top.');
    expect(result()?.detail).toBe('Application · On for this window');
    expect(command?.run()).toBe(true);
    expect(on).toBe(false);
    expect(toast()).toBe('This window no longer stays on top.');
  });
});
