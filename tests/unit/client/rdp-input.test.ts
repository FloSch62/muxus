import { describe, expect, it, vi } from 'vitest';

// Stand-ins for the WebAssembly input types, recording what reaches the session.
vi.mock('../../../client/src/remote-desktop/ironrdp.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  DeviceEvent: {
    keyPressed: (code: number) => `down ${code.toString(16)}`,
    keyReleased: (code: number) => `up ${code.toString(16)}`,
    wheelRotations: (vertical: boolean, amount: number) => `wheel ${vertical ? 'v' : 'h'} ${amount}`,
    mouseMove: (x: number, y: number) => `move ${x} ${y}`,
    mouseButtonPressed: (button: number) => `button down ${button}`,
    mouseButtonReleased: (button: number) => `button up ${button}`,
  },
  InputTransaction: class {
    readonly events: string[] = [];
    addEvent(event: string) {
      this.events.push(event);
    }
  },
}));

const { RdpConnection, isCommandShortcut } = await import('../../../client/src/remote-desktop/rdp-client.js');

/** `commandShortcuts` is the setting a Mac has for Command with C, X, V, A, Z and F. */
function connection(commandShortcuts?: () => boolean) {
  const sent: string[] = [];
  const session = {
    applyInputs: (transaction: { events: string[] }) => sent.push(...transaction.events),
    synchronizeLockKeys: (scroll: boolean, num: boolean, caps: boolean) => sent.push(`sync ${+scroll}${+num}${+caps}`),
    releaseAllInputs: () => sent.push('release all'),
  };
  const canvas = { width: 800, height: 600, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) };
  const Connection = RdpConnection as unknown as new (...args: unknown[]) => typeof RdpConnection.prototype;
  return { rdp: new Connection(session, canvas, false, commandShortcuts), sent };
}

interface KeyState {
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  /** Command on a Mac keyboard, the Windows key on a PC one. */
  meta?: boolean;
  altGraph?: boolean;
  caps?: boolean;
  repeat?: boolean;
  /** What the keyboard layout types with the key; the letter of `code` unless given. */
  key?: string;
}

function key(type: 'keydown' | 'keyup', code: string, state: KeyState = {}) {
  return {
    type,
    code,
    key: state.key ?? (/^Key[A-Z]$/.test(code) ? code.slice(3).toLowerCase() : code),
    repeat: state.repeat ?? false,
    shiftKey: state.shift ?? false,
    ctrlKey: state.ctrl ?? false,
    altKey: state.alt ?? false,
    metaKey: state.meta ?? false,
    getModifierState: (modifier: string) =>
      (modifier === 'CapsLock' && (state.caps ?? false)) || (modifier === 'AltGraph' && (state.altGraph ?? false)),
  } as unknown as KeyboardEvent;
}

describe('RDP keyboard input', () => {
  it('keeps Shift held while typing', () => {
    const { rdp, sent } = connection();
    rdp.key(key('keydown', 'ShiftLeft', { shift: true }));
    rdp.key(key('keydown', 'KeyA', { shift: true }));
    rdp.key(key('keyup', 'KeyA', { shift: true }));
    rdp.key(key('keydown', 'KeyB', { shift: true }));
    // A synchronize event releases every key on Windows; only the first key may send one.
    expect(sent).toEqual(['sync 000', 'down 2a', 'down 1e', 'up 1e', 'down 30']);
  });

  it('presses held modifiers again after syncing a lock toggled elsewhere', () => {
    const { rdp, sent } = connection();
    rdp.key(key('keydown', 'ShiftLeft', { shift: true }));
    sent.length = 0;
    rdp.key(key('keydown', 'KeyA', { shift: true, caps: true }));
    expect(sent).toEqual(['sync 001', 'down 2a', 'down 1e']);
  });

  it('lets a lock key toggle the server without syncing first', () => {
    const { rdp, sent } = connection();
    rdp.key(key('keydown', 'KeyA'));
    sent.length = 0;
    rdp.key(key('keydown', 'CapsLock', { caps: true }));
    expect(sent).toEqual(['down 3a']);
  });

  it('ignores auto-repeat on lock keys and modifiers, but not on other keys', () => {
    const { rdp, sent } = connection();
    rdp.key(key('keydown', 'KeyA'));
    sent.length = 0;
    // IronRDP would send each repeat as release + press: another Caps Lock toggle.
    expect(rdp.key(key('keydown', 'CapsLock', { caps: true, repeat: true }))).toBe(true);
    rdp.key(key('keydown', 'ShiftLeft', { shift: true }));
    rdp.key(key('keydown', 'ShiftLeft', { shift: true, repeat: true }));
    rdp.key(key('keydown', 'KeyB', { shift: true, repeat: true }));
    expect(sent).toEqual(['down 2a', 'down 30']);
  });

  it('keeps AltGr held when the browser reports AltGraph instead of altKey', () => {
    const { rdp, sent } = connection();
    rdp.key(key('keydown', 'KeyA'));
    sent.length = 0;
    // Chrome on Linux: AltRight with getModifierState('AltGraph') and altKey false.
    rdp.key(key('keydown', 'AltRight', { altGraph: true }));
    rdp.key(key('keydown', 'KeyQ', { altGraph: true }));
    rdp.key(key('keyup', 'AltRight'));
    rdp.key(key('keydown', 'KeyQ'));
    expect(sent).toEqual(['down e038', 'down 10', 'up e038', 'down 10']);
  });

  it('presses AltGr itself when it was held before the desktop had focus', () => {
    const { rdp, sent } = connection();
    rdp.key(key('keydown', 'KeyQ', { altGraph: true }));
    rdp.key(key('keydown', 'KeyW', { alt: true }));
    expect(sent).toEqual(['sync 000', 'down e038', 'down 10', 'down 11']);
  });
});

describe('RDP Command shortcuts on a Mac', () => {
  const mac = () => connection(() => true);
  const command = { meta: true };
  const pointer = (meta: boolean) => ({ clientX: 10, clientY: 20, button: 0, metaKey: meta }) as MouseEvent;

  it('sends Command with C, X, V, A, Z and F as Ctrl with the key, without the Windows key', () => {
    for (const [code, scancode] of [
      ['KeyC', '2e'],
      ['KeyX', '2d'],
      ['KeyV', '2f'],
      ['KeyA', '1e'],
      ['KeyZ', '2c'],
      ['KeyF', '21'],
    ] as const) {
      const { rdp, sent } = mac();
      expect(rdp.key(key('keydown', 'MetaLeft', command))).toBe(true);
      expect(sent).toEqual([]);
      expect(rdp.key(key('keydown', code, command))).toBe(true);
      // macOS reports no release of a key let go while Command is down: it goes along.
      expect(sent).toEqual(['sync 000', 'down 1d', `down ${scancode}`, `up ${scancode}`, 'up 1d']);
      rdp.key(key('keyup', 'MetaLeft'));
      expect(sent).toHaveLength(5);
    }
  });

  it('keeps the release of the key to itself when it does come', () => {
    const { rdp, sent } = mac();
    rdp.key(key('keydown', 'MetaLeft', command));
    rdp.key(key('keydown', 'KeyC', command));
    rdp.key(key('keyup', 'MetaLeft'));
    sent.length = 0;
    expect(rdp.key(key('keyup', 'KeyC'))).toBe(true);
    expect(sent).toEqual([]);
    rdp.key(key('keydown', 'KeyC'));
    rdp.key(key('keyup', 'KeyC'));
    expect(sent).toEqual(['down 2e', 'up 2e']);
  });

  it('repeats the shortcut while the key is held, as holding Ctrl+V does', () => {
    const { rdp, sent } = mac();
    rdp.key(key('keydown', 'MetaLeft', command));
    rdp.key(key('keydown', 'KeyV', command));
    sent.length = 0;
    rdp.key(key('keydown', 'KeyV', { ...command, repeat: true }));
    expect(sent).toEqual(['down 1d', 'down 2f', 'up 2f', 'up 1d']);
  });

  it('keeps Shift, so that Command+Shift+V is Ctrl+Shift+V', () => {
    const { rdp, sent } = mac();
    rdp.key(key('keydown', 'MetaLeft', command));
    rdp.key(key('keydown', 'ShiftLeft', { ...command, shift: true }));
    rdp.key(key('keydown', 'KeyV', { ...command, shift: true, key: 'V' }));
    expect(sent).toEqual(['sync 000', 'down 2a', 'down 1d', 'down 2f', 'up 2f', 'up 1d']);
  });

  it('presses the Windows key once for Command by itself', () => {
    const { rdp, sent } = mac();
    rdp.key(key('keydown', 'MetaRight', command));
    expect(sent).toEqual([]);
    rdp.key(key('keyup', 'MetaRight'));
    expect(sent).toEqual(['down e05c', 'up e05c']);
  });

  it('does not press the Windows key when another modifier came in between', () => {
    const { rdp, sent } = mac();
    rdp.key(key('keydown', 'MetaLeft', command));
    rdp.key(key('keydown', 'ShiftLeft', { ...command, shift: true }));
    rdp.key(key('keyup', 'ShiftLeft', command));
    rdp.key(key('keyup', 'MetaLeft'));
    expect(sent).toEqual(['sync 000', 'down 2a', 'up 2a']);
  });

  it('holds the Windows key for every other key', () => {
    const { rdp, sent } = mac();
    rdp.key(key('keydown', 'MetaLeft', command));
    rdp.key(key('keydown', 'KeyE', command));
    rdp.key(key('keyup', 'MetaLeft'));
    expect(sent).toEqual(['sync 000', 'down e05b', 'down 12', 'up e05b']);
  });

  it('holds the Windows key when Ctrl or Option is down as well', () => {
    for (const [code, scancode, state] of [
      ['ControlLeft', '1d', { ctrl: true }],
      ['AltLeft', '38', { alt: true }],
    ] as const) {
      const { rdp, sent } = mac();
      rdp.key(key('keydown', 'MetaLeft', command));
      rdp.key(key('keydown', code, { ...command, ...state }));
      rdp.key(key('keydown', 'KeyC', { ...command, ...state }));
      expect(sent).toEqual(['sync 000', `down ${scancode}`, 'down e05b', 'down 2e']);
    }
  });

  it('lets go of the Windows key under Ctrl for a shortcut after another key', () => {
    const { rdp, sent } = mac();
    rdp.key(key('keydown', 'MetaLeft', command));
    rdp.key(key('keydown', 'KeyE', command));
    sent.length = 0;
    rdp.key(key('keydown', 'KeyC', command));
    // Released with Ctrl down, the Windows key does not open the Start menu.
    expect(sent).toEqual(['down 1d', 'up e05b', 'down 2e', 'up 2e', 'up 1d']);
    sent.length = 0;
    // Command is still down: it is the Windows key again for the key after.
    rdp.key(key('keydown', 'KeyR', command));
    rdp.key(key('keyup', 'MetaLeft'));
    expect(sent).toEqual(['down e05b', 'down 13', 'up e05b']);
  });

  it('holds the Windows key for a click and for the wheel', () => {
    const click = mac();
    click.rdp.key(key('keydown', 'MetaLeft', command));
    click.rdp.pointerButton(pointer(true), true);
    click.rdp.pointerButton(pointer(true), false);
    click.rdp.key(key('keyup', 'MetaLeft'));
    // Down before the button, as the server saw it without the wait.
    expect(click.sent).toEqual(['down e05b', 'move 10 20', 'button down 0', 'move 10 20', 'button up 0', 'up e05b']);

    const wheel = mac();
    wheel.rdp.key(key('keydown', 'MetaLeft', command));
    wheel.rdp.wheel({ deltaX: 0, deltaY: 100, deltaMode: 0, metaKey: true } as WheelEvent);
    wheel.rdp.key(key('keyup', 'MetaLeft'));
    expect(wheel.sent).toEqual(['down e05b', 'wheel v -100', 'up e05b']);
  });

  it('sends the shortcut when Command went down before the desktop had the keyboard', () => {
    const { rdp, sent } = mac();
    rdp.key(key('keydown', 'KeyV', command));
    rdp.key(key('keyup', 'MetaLeft'));
    // The release of a Command key the server never saw down is dropped by IronRDP.
    expect(sent).toEqual(['sync 000', 'down 1d', 'down 2f', 'up 2f', 'up 1d', 'up e05b']);
  });

  it('forgets a waiting Command key when the keyboard goes elsewhere', () => {
    const { rdp, sent } = mac();
    rdp.key(key('keydown', 'MetaLeft', command));
    // Command+Tab to another application: no release reaches the desktop.
    rdp.releaseAll();
    rdp.key(key('keydown', 'KeyE'));
    expect(sent).toEqual(['release all', 'sync 000', 'down 12']);
  });

  it('forgets a waiting Command key that is no longer down', () => {
    const { rdp, sent } = mac();
    rdp.key(key('keydown', 'MetaLeft', command));
    rdp.key(key('keydown', 'KeyE'));
    expect(sent).toEqual(['sync 000', 'down 12']);
  });

  it('goes by the letter the keyboard layout types, and by position without Latin letters', () => {
    // German: Z is where a US keyboard has Y. French: A is where it has Q.
    expect(isCommandShortcut(key('keydown', 'KeyY', { ...command, key: 'z' }))).toBe(true);
    expect(isCommandShortcut(key('keydown', 'KeyZ', { ...command, key: 'y' }))).toBe(false);
    expect(isCommandShortcut(key('keydown', 'KeyQ', { ...command, key: 'a' }))).toBe(true);
    expect(isCommandShortcut(key('keydown', 'KeyA', { ...command, key: 'q' }))).toBe(false);
    // Russian: the key for copying types «с», the Cyrillic letter.
    expect(isCommandShortcut(key('keydown', 'KeyC', { ...command, key: 'с' }))).toBe(true);
    expect(isCommandShortcut(key('keydown', 'KeyE', { ...command, key: 'у' }))).toBe(false);
    expect(isCommandShortcut(key('keydown', 'Digit1', { ...command, key: '1' }))).toBe(false);
    expect(isCommandShortcut(key('keydown', 'KeyC'))).toBe(false);

    const { rdp, sent } = mac();
    rdp.key(key('keydown', 'MetaLeft', command));
    rdp.key(key('keydown', 'KeyY', { ...command, key: 'z' }));
    // The key's position goes to the server, whose layout makes it Z again.
    expect(sent).toEqual(['sync 000', 'down 1d', 'down 15', 'up 15', 'up 1d']);
  });

  it('leaves Command the Windows key when the setting is off, as on other computers', () => {
    for (const { rdp, sent } of [connection(() => false), connection()]) {
      rdp.key(key('keydown', 'MetaLeft', command));
      rdp.key(key('keydown', 'KeyC', command));
      rdp.key(key('keyup', 'KeyC', command));
      rdp.key(key('keyup', 'MetaLeft'));
      expect(sent).toEqual(['sync 000', 'down e05b', 'down 2e', 'up 2e', 'up e05b']);
    }
  });

  it('follows the setting while the session is open', () => {
    let on = false;
    const { rdp, sent } = connection(() => on);
    rdp.key(key('keydown', 'KeyA'));
    rdp.key(key('keyup', 'KeyA'));
    on = true;
    sent.length = 0;
    rdp.key(key('keydown', 'MetaLeft', command));
    rdp.key(key('keydown', 'KeyC', command));
    expect(sent).toEqual(['down 1d', 'down 2e', 'up 2e', 'up 1d']);
  });
});

describe('RDP wheel input', () => {
  vi.stubGlobal('WheelEvent', { DOM_DELTA_PIXEL: 0, DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 });
  const wheel = (deltaX: number, deltaY: number) => ({ deltaX, deltaY, deltaMode: 0 }) as WheelEvent;

  it('scrolls up for a negative deltaY and right for a positive deltaX', () => {
    const { rdp, sent } = connection();
    rdp.wheel(wheel(0, 100));
    rdp.wheel(wheel(40, 0));
    expect(sent).toEqual(['wheel v -100', 'wheel h 40']);
  });

  it('sends both axes of a diagonal trackpad scroll', () => {
    const { rdp, sent } = connection();
    rdp.wheel(wheel(-12.4, -30.6));
    expect(sent).toEqual(['wheel v 31', 'wheel h -12']);
  });
});
