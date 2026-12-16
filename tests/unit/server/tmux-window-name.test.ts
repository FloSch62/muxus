import { describe, expect, it } from 'vitest';
import { WindowNameFilter } from '../../../server/src/tmux/window-name.js';

const ESC = '\x1b';
const shown = (filter: WindowNameFilter, ...pieces: string[]) =>
  pieces.map((piece) => filter.push(Buffer.from(piece, 'utf8')).toString('utf8')).join('');

describe('the window names in what a tmux pane prints', () => {
  it('takes out the name a shell gives its window before a command', () => {
    // What oh-my-zsh prints where TERM says tmux: the pane title, the window name, then the output.
    const printed = `${ESC}]2;echo one${ESC}\\${ESC}kecho${ESC}\\one-2\r\n`;
    expect(shown(new WindowNameFilter(), printed)).toBe(`${ESC}]2;echo one${ESC}\\one-2\r\n`);
  });

  it('hands on a piece with nothing to take out as it is', () => {
    const piece = Buffer.from('plain text\r\n');
    expect(new WindowNameFilter().push(piece)).toBe(piece);
  });

  it('leaves every other sequence to the terminal', () => {
    const printed = `${ESC}[31mred${ESC}[0m ${ESC}(B ${ESC}7${ESC}8 ${ESC}]0;title\x07 ${ESC}${ESC}[1m`;
    expect(shown(new WindowNameFilter(), printed)).toBe(printed);
  });

  it('follows a name across pieces, wherever they end', () => {
    const printed = `a${ESC}k..rojects/muxus${ESC}\\b${ESC}[1mc${ESC}kzsh${ESC}\\d`;
    for (let cut = 1; cut < printed.length; cut++) {
      expect(shown(new WindowNameFilter(), printed.slice(0, cut), printed.slice(cut))).toBe(`ab${ESC}[1mcd`);
    }
    expect(shown(new WindowNameFilter(), ...printed.split(''))).toBe(`ab${ESC}[1mcd`);
  });

  it('keeps a lone escape until it knows what follows', () => {
    const filter = new WindowNameFilter();
    expect(shown(filter, `x${ESC}`)).toBe('x');
    expect(shown(filter, '[2J')).toBe(`${ESC}[2J`);
  });

  it('lets go of a name another sequence cuts short, or that never ends', () => {
    expect(shown(new WindowNameFilter(), `${ESC}kna${ESC}[1mbold`)).toBe(`${ESC}[1mbold`);
    expect(shown(new WindowNameFilter(), `${ESC}kna\x18after`)).toBe('after');
    const filter = new WindowNameFilter();
    expect(shown(filter, `${ESC}k${'x'.repeat(5000)}`)).toHaveLength(5000 - 4097);
    expect(shown(filter, 'shown')).toBe('shown');
  });

  it('carries on from what tmux held of an unfinished sequence when a screen was read', () => {
    const filter = new WindowNameFilter();
    shown(filter, `${ESC}kstale`);
    // The screen was read while a name was half printed: its rest is no text.
    expect(filter.resume(Buffer.from(`${ESC}kec`)).toString()).toBe('');
    expect(shown(filter, `ho${ESC}\\out`)).toBe('out');
    // Nothing held: the pane starts with plain output.
    expect(filter.resume(Buffer.alloc(0))).toHaveLength(0);
    expect(shown(filter, 'kept')).toBe('kept');
  });
});
