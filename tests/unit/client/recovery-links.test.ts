import type { ILink, ILinkProvider, Terminal } from '@xterm/xterm';
import { describe, expect, it, vi } from 'vitest';
import { ENDED_SESSION_ROOM, endedSessionLine, reconnectPrompt } from '../../../client/src/connection-recovery.js';
import { attachRecoveryLinks } from '../../../client/src/terminal/recovery-links.js';

// The client's own copy, which is the patched one.
const xterm = (await import(
  new URL('../../../client/node_modules/@xterm/xterm/lib/xterm.mjs', import.meta.url).href
)) as typeof import('@xterm/xterm');

const PROMPT = reconnectPrompt(true, 'ssh');

/** A terminal `cols` wide that shows `lines`, with the cursor on the row below them. */
function setup(lines: string[], cols = 80) {
  const rows = lines.flatMap((line) => {
    const parts = line.match(new RegExp(`.{1,${cols}}`, 'g')) ?? [''];
    return parts.map((text, index) => ({
      isWrapped: index > 0,
      length: cols,
      translateToString: () => text,
      getCell: (column: number, cell: { chars: string }) => {
        cell.chars = text[column] ?? '';
        return cell;
      },
    }));
  });
  let provider!: ILinkProvider;
  let selected = false;
  let ended = true;
  const term = {
    buffer: {
      active: {
        baseY: 0,
        cursorY: rows.length,
        getLine: (index: number) => rows[index],
        getNullCell: () => ({
          chars: '',
          getChars() {
            return this.chars;
          },
          getWidth: () => 1,
        }),
      },
    },
    hasSelection: () => selected,
    registerLinkProvider: (registered: ILinkProvider) => {
      provider = registered;
      return { dispose() {} };
    },
  } as unknown as Terminal;
  const actions = { reconnect: vi.fn(), diagnose: vi.fn() };
  attachRecoveryLinks(term, () => ended, actions);
  return {
    actions,
    rows: rows.length,
    links: (row: number): ILink[] => {
      let provided: ILink[] | undefined;
      provider.provideLinks(row, (links) => (provided = links));
      return provided ?? [];
    },
    select: (value: boolean) => (selected = value),
    setEnded: (value: boolean) => (ended = value),
  };
}

const click = (link: ILink, modifiers: Partial<MouseEvent> = {}) =>
  link.activate({ button: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...modifiers } as MouseEvent, link.text);

describe('the words of an ended session’s last line', () => {
  it('do with a plain click what their keys do', () => {
    const { links, rows, actions } = setup(['uptime', PROMPT]);
    const [diagnose, reconnect] = links(rows);
    expect([diagnose!.text, reconnect!.text]).toEqual([
      'Press D to diagnose the connection',
      'any other key to reconnect',
    ]);

    click(diagnose!);
    expect(actions.diagnose).toHaveBeenCalledOnce();
    expect(actions.reconnect).not.toHaveBeenCalled();
    click(reconnect!);
    expect(actions.reconnect).toHaveBeenCalledOnce();
  });

  it('are found over a line break in a narrow pane', () => {
    const { links, rows } = setup([PROMPT], 30);
    expect(rows).toBe(3);
    for (const row of [1, 2, 3]) {
      expect(links(row)[0]!.range).toEqual({ start: { x: 1, y: 1 }, end: { x: 4, y: 2 } });
    }
  });

  it('are plain text in older lines and once the session is back', () => {
    const { links, rows, setEnded } = setup([PROMPT, 'the report', PROMPT]);
    expect(links(1)).toEqual([]);
    expect(links(rows)).toHaveLength(2);
    setEnded(false);
    expect(links(rows)).toEqual([]);
  });

  it('do nothing when text was selected or another button or key is involved', () => {
    const { links, rows, actions, select } = setup([PROMPT]);
    const reconnect = links(rows)[1]!;
    select(true);
    click(reconnect);
    select(false);
    click(reconnect, { button: 2 });
    click(reconnect, { shiftKey: true });
    expect(actions.reconnect).not.toHaveBeenCalled();
  });
});

describe('what is said over a program that was cut off', () => {
  /** A terminal with a full screen on it, a scroll region and a colour set, and the cursor at `row`, `column`. */
  async function cutOff({ cols = 70, row = 4, column = 9 } = {}) {
    const term = new xterm.Terminal({ allowProposedApi: true, cols, rows: 10 }) as Terminal;
    const register = vi.spyOn(term, 'registerLinkProvider');
    attachRecoveryLinks(term, () => true, { reconnect: vi.fn(), diagnose: vi.fn() });
    const provider = register.mock.calls[0]![0];
    const print = (data: string) => new Promise<void>((resolve) => term.write(data, resolve));
    const rows = Array.from({ length: 10 }, (_, index) => `\x1b[${index + 1};1Hprogram row ${index + 1}`);
    await print(`\x1b[?1049h${rows.join('')}\x1b[2;6r\x1b[44m\x1b[${row};${column}H`);
    return {
      print,
      screen: () => Array.from({ length: 10 }, (_, index) => term.buffer.active.getLine(index)!.translateToString(true)),
      background: (index: number) => term.buffer.active.getLine(index)!.getCell(0)!.isBgDefault(),
      links: (index: number) => {
        let texts: string[] = [];
        provider.provideLinks(index, (links) => (texts = (links ?? []).map(({ text }) => text)));
        return texts;
      },
    };
  }
  const ended = (cols: number) =>
    ENDED_SESSION_ROOM + endedSessionLine('[connection lost]', '31', cols) + endedSessionLine(PROMPT, '1;36', cols);

  it('stands on rows of its own, and the words are found', async () => {
    const { print, screen, background, links } = await cutOff();
    await print(ended(70));
    expect(screen()).toEqual([
      'program row 1', 'program row 2', 'program row 3', 'program row 4',
      '[connection lost]', PROMPT, '',
      'program row 5', 'program row 6', 'program row 7',
    ]);
    expect(background(6)).toBe(true);
    expect(links(6)).toEqual(['Press D to diagnose the connection', 'any other key to reconnect']);
  });

  it('has as many rows as it needs in a narrow pane', async () => {
    const { print, screen, links } = await cutOff({ cols: 40 });
    await print(ended(40));
    expect(screen().slice(3)).toEqual([
      'program row 4', '[connection lost]', PROMPT.slice(0, 40), PROMPT.slice(40), '',
      'program row 5', 'program row 6',
    ]);
    expect(links(7)).toHaveLength(2);
  });

  it('is there as well when the program left the cursor in the last row', async () => {
    const { print, screen } = await cutOff({ row: 10 });
    await print(ended(70));
    expect(screen().slice(6)).toEqual(['program row 10', '[connection lost]', PROMPT, '']);
  });
});
