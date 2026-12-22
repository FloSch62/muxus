import type { ILink, ILinkProvider, Terminal } from '@xterm/xterm';
import { describe, expect, it, vi } from 'vitest';
import { reconnectPrompt } from '../../../client/src/connection-recovery.js';
import { attachRecoveryLinks } from '../../../client/src/terminal/recovery-links.js';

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
    expect([diagnose!.text, reconnect!.text]).toEqual(['diagnose the connection', 'reconnect']);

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
      expect(links(row)[0]!.range).toEqual({ start: { x: 12, y: 1 }, end: { x: 4, y: 2 } });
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
