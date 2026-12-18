import { describe, expect, it } from 'vitest';
import { terminalMiddleClick } from '../../../client/src/terminal/middle-click.js';

describe('terminal middle click', () => {
  const click = { action: 'paste', programOwnsClick: false, pastesSelectionItself: false } as const;

  it('pastes the clipboard on macOS and Windows', () => {
    expect(terminalMiddleClick(click)).toBe('paste');
  });

  it('leaves the paste of the selection to Linux', () => {
    expect(terminalMiddleClick({ ...click, pastesSelectionItself: true })).toBe('selection');
  });

  it('pastes nothing when the setting says so, and holds Linux back as well', () => {
    expect(terminalMiddleClick({ ...click, action: 'none' })).toBe('nothing');
    expect(terminalMiddleClick({ ...click, action: 'none', pastesSelectionItself: true })).toBe(
      'nothing',
    );
  });

  it('leaves the click to a program that reads the mouse', () => {
    expect(terminalMiddleClick({ ...click, programOwnsClick: true })).toBe('nothing');
    expect(terminalMiddleClick({ ...click, programOwnsClick: true, pastesSelectionItself: true })).toBe(
      'nothing',
    );
  });
});
