import type { Terminal } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';

// The client's own copy, which is the patched one.
const xterm = (await import(
  new URL('../../../client/node_modules/@xterm/xterm/lib/xterm.mjs', import.meta.url).href
)) as typeof import('@xterm/xterm');

/** What xterm draws on the lines of a terminal, which it keeps to itself. */
type Drawn = { _core: { _decorationService: { decorations: Iterable<unknown> } } };

const newTerminal = () => new xterm.Terminal({ allowProposedApi: true, cols: 40, rows: 20 });
const write = (term: Terminal, data: string) => new Promise<void>((resolve) => term.write(data, resolve));
const drawn = (term: Terminal) => [...(term as unknown as Drawn)._core._decorationService.decorations].length;

/** Mark a line, as Find and the keyword colors do. */
const mark = (term: Terminal, line: number) => {
  const { baseY, cursorY } = term.buffer.active;
  return term.registerDecoration({ marker: term.registerMarker(line - baseY - cursorY) });
};

// Part of the patch in patches/@xterm__xterm. Without it, some marks of lines that go together stay
// on whatever is printed there next.
describe('marks on the lines of a terminal', () => {
  it('go with the lines a program draws again in place', async () => {
    const term = newTerminal();
    await write(term, 'above\r\n');
    mark(term, 0);
    for (let round = 0; round < 3; round++) {
      await write(term, Array.from({ length: 12 }, (_, line) => `line ${line}`).join('\r\n'));
      // The cursor goes back to line 1, which only becomes empty and would keep a mark.
      for (let line = 2; line <= 12; line++) mark(term, line);
      expect(drawn(term)).toBe(12);
      await write(term, '\x1b[11A\r\x1b[J');
      expect(drawn(term)).toBe(1);
    }
  });

  it('go with the screen of a full-screen program that ends', async () => {
    const term = newTerminal();
    await write(term, 'one\r\ntwo\r\nthree');
    for (let line = 0; line < 3; line++) mark(term, line);
    await write(term, '\x1b[?1049h\x1b[H1\r\n2\r\n3\r\n4\r\n5\r\n6');
    for (let line = 0; line < 6; line++) mark(term, line);
    // The current match, which Find takes away before the others.
    mark(term, 4)?.dispose();
    expect(drawn(term)).toBe(9);
    await write(term, '\x1b[?1049l');
    expect(drawn(term)).toBe(3);
  });
});
