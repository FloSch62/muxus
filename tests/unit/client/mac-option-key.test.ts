import { describe, expect, it } from 'vitest';
import {
  optionIsMeta,
  trackOptionKeys,
  type HeldOptionKeys,
} from '../../../client/src/terminal/mac-option-key.js';

const NONE: HeldOptionKeys = { left: false, right: false };

/** The Option keys held after a run of key events. */
function after(...events: Array<[type: 'keydown' | 'keyup', code: string, altKey: boolean]>): HeldOptionKeys {
  return events.reduce(
    (held, [type, code, altKey]) => trackOptionKeys(held, { type, code, altKey }),
    NONE,
  );
}

describe('tracking the Option keys', () => {
  it('learns the side from the Option key itself', () => {
    expect(after(['keydown', 'AltLeft', true])).toEqual({ left: true, right: false });
    expect(after(['keydown', 'AltRight', true])).toEqual({ left: false, right: true });
  });

  it('keeps the side while other keys are typed', () => {
    expect(
      after(['keydown', 'AltLeft', true], ['keydown', 'KeyB', true], ['keyup', 'KeyB', true]),
    ).toEqual({ left: true, right: false });
  });

  it('follows each key when both are held', () => {
    const both = after(['keydown', 'AltLeft', true], ['keydown', 'AltRight', true]);
    expect(both).toEqual({ left: true, right: true });
    // Releasing one leaves Option down, held by the other.
    expect(trackOptionKeys(both, { type: 'keyup', code: 'AltLeft', altKey: true })).toEqual({
      left: false,
      right: true,
    });
  });

  it('forgets a key on its release', () => {
    expect(after(['keydown', 'AltLeft', true], ['keyup', 'AltLeft', false])).toEqual(NONE);
  });

  it('forgets a key whose release never arrived', () => {
    // Option went up while another window had the keyboard.
    expect(after(['keydown', 'AltRight', true], ['keydown', 'KeyA', false])).toEqual(NONE);
  });
});

describe('Option as Meta', () => {
  const left = { left: true, right: false };
  const right = { left: false, right: true };
  const both = { left: true, right: true };

  it('types characters unless asked otherwise', () => {
    for (const held of [NONE, left, right, both]) expect(optionIsMeta('off', held)).toBe(false);
  });

  it('is Meta on both keys', () => {
    for (const held of [NONE, left, right, both]) expect(optionIsMeta('both', held)).toBe(true);
  });

  it('is Meta on the chosen side only', () => {
    expect(optionIsMeta('left', left)).toBe(true);
    expect(optionIsMeta('left', right)).toBe(false);
    expect(optionIsMeta('right', right)).toBe(true);
    expect(optionIsMeta('right', left)).toBe(false);
  });

  it('lets the typing key win while both are held', () => {
    expect(optionIsMeta('left', both)).toBe(false);
    expect(optionIsMeta('right', both)).toBe(false);
  });

  it('types characters when the side is unknown', () => {
    // The window got the keyboard with Option already down.
    expect(optionIsMeta('left', NONE)).toBe(false);
    expect(optionIsMeta('right', NONE)).toBe(false);
  });
});
