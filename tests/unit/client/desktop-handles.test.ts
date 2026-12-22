import { describe, expect, it, vi } from 'vitest';
import { desktopHandle, registerDesktop } from '../../../client/src/remote-desktop/desktop-handles.js';

describe('desktop handles', () => {
  it('reaches the desktop of a tab until that desktop goes', () => {
    const sendCtrlAltDel = vi.fn();
    const unregister = registerDesktop('vnc', { sendCtrlAltDel });
    desktopHandle('vnc')?.sendCtrlAltDel();
    expect(sendCtrlAltDel).toHaveBeenCalledOnce();
    expect(desktopHandle('rdp')).toBeUndefined();
    unregister();
    expect(desktopHandle('vnc')).toBeUndefined();
  });

  it('keeps a new connection when the old one of the same tab cleans up late', () => {
    const next = { sendCtrlAltDel: vi.fn() };
    const unregisterOld = registerDesktop('vnc', { sendCtrlAltDel: vi.fn() });
    const unregisterNext = registerDesktop('vnc', next);
    unregisterOld();
    expect(desktopHandle('vnc')).toBe(next);
    unregisterNext();
  });
});
