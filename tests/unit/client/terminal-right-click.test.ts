import { describe, expect, it } from 'vitest';
import {
  rightClickOwnedByProgram,
  rightClickTakenFromProgram,
  terminalRightClickIntent,
  xtermRightClickSelectsWord,
} from '../../../client/src/terminal/right-click.js';

describe('terminal right click', () => {
  it('preserves the macOS word-selection convention only for an empty context menu', () => {
    expect(xtermRightClickSelectsWord(true, 'menu', false)).toBe(true);
    expect(xtermRightClickSelectsWord(true, 'menu', true)).toBe(false);
    expect(xtermRightClickSelectsWord(true, 'copy-paste', false)).toBe(false);
    expect(xtermRightClickSelectsWord(true, 'paste', false)).toBe(false);
  });

  it('keeps xterm word selection disabled on Linux and Windows', () => {
    expect(xtermRightClickSelectsWord(false, 'menu', false)).toBe(false);
    expect(xtermRightClickSelectsWord(false, 'menu', true)).toBe(false);
    expect(xtermRightClickSelectsWord(false, 'copy-paste', false)).toBe(false);
    expect(xtermRightClickSelectsWord(false, 'paste', false)).toBe(false);
  });

  it('copies the same existing selection regardless of the click position', () => {
    const selection = 'the original\nselection';

    expect(terminalRightClickIntent('copy-paste', selection)).toEqual({
      kind: 'copy',
      selection,
    });
  });

  it('pastes when copy-paste mode starts without a selection', () => {
    expect(terminalRightClickIntent('copy-paste', '')).toEqual({ kind: 'paste' });
  });

  it('always pastes in paste mode even when text is selected', () => {
    expect(terminalRightClickIntent('paste', 'leave this selected')).toEqual({ kind: 'paste' });
  });

  it('snapshots the selection for context-menu Copy', () => {
    expect(terminalRightClickIntent('menu', 'selected when opened')).toEqual({
      kind: 'menu',
      selection: 'selected when opened',
    });
    expect(terminalRightClickIntent('menu', '')).toEqual({ kind: 'menu', selection: '' });
  });

  it('never lets xterm select a word for a click the program owns', () => {
    expect(xtermRightClickSelectsWord(true, 'menu', false, true)).toBe(false);
  });

  describe('programs with mouse reporting on', () => {
    const click = {
      mouseTrackingMode: 'vt200',
      shiftKey: false,
      altKey: false,
      isMac: false,
      macOptionClickForcesSelection: false,
    };

    it('leaves the click to Muxus when no program asked for the mouse', () => {
      expect(rightClickOwnedByProgram({ ...click, mouseTrackingMode: 'none' })).toBe(false);
    });

    it('gives a plain right click to the program in every tracking mode', () => {
      for (const mouseTrackingMode of ['x10', 'vt200', 'drag', 'any']) {
        expect(rightClickOwnedByProgram({ ...click, mouseTrackingMode })).toBe(true);
      }
    });

    it('takes the click back with Shift on Linux and Windows', () => {
      expect(rightClickOwnedByProgram({ ...click, shiftKey: true })).toBe(false);
    });

    it('takes it back on macOS only with Option when Option-click forces selection', () => {
      const mac = { ...click, isMac: true };
      expect(rightClickOwnedByProgram({ ...mac, shiftKey: true })).toBe(true);
      expect(rightClickOwnedByProgram({ ...mac, altKey: true })).toBe(true);
      expect(
        rightClickOwnedByProgram({ ...mac, altKey: true, macOptionClickForcesSelection: true }),
      ).toBe(false);
    });

    it('takes a pasting click from the program when the clipboard holds only a picture', () => {
      const paste = terminalRightClickIntent('paste', '');
      expect(
        rightClickTakenFromProgram({ programOwnsClick: true, intent: paste, clipboardHoldsOnlyImage: true }),
      ).toBe(true);
      expect(
        rightClickTakenFromProgram({
          programOwnsClick: true,
          intent: terminalRightClickIntent('copy-paste', ''),
          clipboardHoldsOnlyImage: true,
        }),
      ).toBe(true);
    });

    it('leaves text, menus and copies to the program', () => {
      const paste = terminalRightClickIntent('paste', '');
      expect(
        rightClickTakenFromProgram({ programOwnsClick: true, intent: paste, clipboardHoldsOnlyImage: false }),
      ).toBe(false);
      expect(
        rightClickTakenFromProgram({
          programOwnsClick: true,
          intent: terminalRightClickIntent('menu', ''),
          clipboardHoldsOnlyImage: true,
        }),
      ).toBe(false);
      expect(
        rightClickTakenFromProgram({
          programOwnsClick: true,
          intent: terminalRightClickIntent('copy-paste', 'selected'),
          clipboardHoldsOnlyImage: true,
        }),
      ).toBe(false);
    });

    it('has nothing to take when the click is Muxus\'s already', () => {
      expect(
        rightClickTakenFromProgram({
          programOwnsClick: false,
          intent: terminalRightClickIntent('paste', ''),
          clipboardHoldsOnlyImage: true,
        }),
      ).toBe(false);
    });
  });
});
