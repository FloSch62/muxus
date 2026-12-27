import { describe, expect, it } from 'vitest';
import { isGraphicsReply, isTerminalReply, muteTerminalReplies, type ReplyParser } from '../../../client/src/terminal/rex-replies.js';
import { hexColor, themeColors } from '../../../client/src/terminal/terminal-colors.js';

type Id = { prefix?: string; intermediates?: string; final: string };
const key = (id: Id) => `${id.prefix ?? ''}|${id.intermediates ?? ''}|${id.final}`;

/** A parser that dispatches the way xterm's does: the handler registered last is asked first. */
function fakeParser() {
  const csi = new Map<string, Array<(params: Array<number | number[]>) => boolean>>();
  const dcs = new Map<string, Array<(data: string, params: Array<number | number[]>) => boolean>>();
  const osc = new Map<number, Array<(data: string) => boolean>>();
  const add = <K, H>(map: Map<K, H[]>, id: K, handler: H) => {
    const list = map.get(id) ?? [];
    list.push(handler);
    map.set(id, list);
    return {
      dispose: () => {
        list.splice(list.indexOf(handler), 1);
      },
    };
  };
  const parser: ReplyParser = {
    registerCsiHandler: (id, callback) => add(csi, key(id), callback),
    registerDcsHandler: (id, callback) => add(dcs, key(id), callback),
    registerOscHandler: (ident, callback) => add(osc, ident, callback),
  };
  const ask = <H>(handlers: H[] | undefined, call: (handler: H) => boolean) => {
    for (const handler of [...(handlers ?? [])].reverse()) if (call(handler)) return true;
    return false;
  };
  return {
    parser,
    /** Whether a sequence was taken before xterm's own handler would see it. */
    csi: (id: Id, params: Array<number | number[]> = []) => ask(csi.get(key(id)), (handler) => handler(params)),
    dcs: (id: Id, data = '') => ask(dcs.get(key(id)), (handler) => handler(data, [])),
    osc: (ident: number, data: string) => ask(osc.get(ident), (handler) => handler(data)),
  };
}

describe('isTerminalReply', () => {
  it('knows the answers of xterm and its image addon, and focus reports', () => {
    for (const reply of [
      '\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b[?62;4;9;22c', '\x1b[3;11R', '\x1b[?3;11R', '\x1b[0n', '\x1b[?997;1n',
      '\x1b[8;24;80t', '\x1b[?2026;2$y', '\x1b[4;2$y', '\x1b[?0u', '\x1b[?1;0;256S', '\x1b[I', '\x1b[O',
      '\x1bP>|xterm.js(6.1.0)\x1b\\', '\x1bP1$r0m\x1b\\', '\x1b]11;rgb:0000/0000/0000\x1b\\',
      '\x1b]4;1;rgb:cccc/0000/0000\x1b\\', '\x1b_Gi=1;OK\x1b\\',
    ]) {
      expect(isTerminalReply(reply), JSON.stringify(reply)).toBe(true);
    }
  });

  it('leaves text, keys, pastes and the mouse alone', () => {
    for (const input of [
      'ls -la\r', 'R', '\x1b', '\x03', '日本', '\x1b[A', '\x1bOA', '\x1b[1;5C', '\x1b[3~', '\x1b[H', '\x1bOR', '\x1b[97;5u',
      '\x1b[1;2:3R', '\x1b[200~\x1b[3;11R\x1b[201~', '\x1b[<0;10;5M', '\x1b[<0;10;5m',
    ]) {
      expect(isTerminalReply(input), JSON.stringify(input)).toBe(false);
    }
  });
});

describe('muteTerminalReplies', () => {
  it('takes every question the terminal would answer', () => {
    const terminal = fakeParser();
    muteTerminalReplies(terminal.parser);
    // Device attributes, status and cursor position, modes, name, keyboard flags, graphics.
    expect(terminal.csi({ final: 'c' })).toBe(true);
    expect(terminal.csi({ prefix: '>', final: 'c' })).toBe(true);
    expect(terminal.csi({ prefix: '=', final: 'c' })).toBe(true);
    expect(terminal.csi({ final: 'n' }, [6])).toBe(true);
    expect(terminal.csi({ prefix: '?', final: 'n' }, [996])).toBe(true);
    expect(terminal.csi({ intermediates: '$', final: 'p' }, [4])).toBe(true);
    expect(terminal.csi({ prefix: '?', intermediates: '$', final: 'p' }, [2026])).toBe(true);
    expect(terminal.csi({ prefix: '>', final: 'q' })).toBe(true);
    expect(terminal.csi({ prefix: '?', final: 'u' })).toBe(true);
    expect(terminal.csi({ prefix: '?', final: 'S' }, [1, 1])).toBe(true);
    // Settings and terminfo capabilities.
    expect(terminal.dcs({ intermediates: '$', final: 'q' }, 'm')).toBe(true);
    expect(terminal.dcs({ intermediates: '+', final: 'q' }, '544e')).toBe(true);
  });

  it('lets through what only sets something', () => {
    const terminal = fakeParser();
    muteTerminalReplies(terminal.parser);
    // Setting keyboard flags, soft reset, scrolling: same letters, other markers.
    expect(terminal.csi({ prefix: '>', final: 'u' }, [1])).toBe(false);
    expect(terminal.csi({ intermediates: '!', final: 'p' })).toBe(false);
    expect(terminal.csi({ final: 'S' }, [3])).toBe(false);
    expect(terminal.csi({ final: 'm' }, [1])).toBe(false);
    // A sixel picture is a DCS q without the question's marker.
    expect(terminal.dcs({ final: 'q' }, '#0;2;0;0;0')).toBe(false);
  });

  it('tells a window report from the other window operations', () => {
    const terminal = fakeParser();
    muteTerminalReplies(terminal.parser);
    for (const report of [11, 13, 14, 15, 16, 18, 19, 20, 21]) {
      expect(terminal.csi({ final: 't' }, [report]), `CSI ${report} t`).toBe(true);
    }
    // Saving and restoring the title, resizing: nothing is answered.
    expect(terminal.csi({ final: 't' }, [22, 0])).toBe(false);
    expect(terminal.csi({ final: 't' }, [23, 0])).toBe(false);
    expect(terminal.csi({ final: 't' }, [8, 24, 80])).toBe(false);
    expect(terminal.csi({ final: 't' }, [])).toBe(false);
  });

  it('takes color and clipboard questions and lets the settings through', () => {
    const terminal = fakeParser();
    muteTerminalReplies(terminal.parser);
    expect(terminal.osc(10, '?')).toBe(true);
    expect(terminal.osc(11, '?')).toBe(true);
    expect(terminal.osc(12, '?')).toBe(true);
    expect(terminal.osc(4, '1;?')).toBe(true);
    expect(terminal.osc(4, '1;rgb:ff/00/00;2;?')).toBe(true);
    expect(terminal.osc(52, 'c;?')).toBe(true);
    expect(terminal.osc(7501, '?')).toBe(true);

    expect(terminal.osc(11, 'rgb:00/00/00')).toBe(false);
    expect(terminal.osc(4, '1;rgb:ff/00/00')).toBe(false);
    expect(terminal.osc(52, 'c;aGVsbG8/')).toBe(false);
    expect(terminal.osc(7501, 'state=working:app=make')).toBe(false);
    expect(terminal.osc(0, 'a title?')).toBe(false);
    expect(terminal.osc(8, ';https://example.test/?q=1')).toBe(false);
  });

  it('answers before the handlers that were there first, and steps aside when disposed', () => {
    const terminal = fakeParser();
    const replies: string[] = [];
    terminal.parser.registerOscHandler(7501, (data) => {
      replies.push(data);
      return true;
    });
    const muted = muteTerminalReplies(terminal.parser);
    terminal.osc(7501, '?');
    terminal.osc(7501, 'state=done');
    expect(replies).toEqual(['state=done']);
    muted.dispose();
    terminal.osc(7501, '?');
    expect(replies).toEqual(['state=done', '?']);
    expect(terminal.csi({ final: 'c' })).toBe(false);
  });
});

describe('isGraphicsReply', () => {
  it('knows the answer to a picture from what a person types', () => {
    expect(isGraphicsReply('\x1b_Gi=31;OK\x1b\\')).toBe(true);
    expect(isGraphicsReply('\x1b_Gi=1;OK\x1b\\\x1b_Gi=2;ENOENT:missing\x1b\\')).toBe(true);
    expect(isGraphicsReply('ls -l\r')).toBe(false);
    expect(isGraphicsReply('\x1b[A')).toBe(false);
    expect(isGraphicsReply('\x1b_Gi=31;OK\x1b\\x')).toBe(false);
    expect(isGraphicsReply('')).toBe(false);
  });
});

describe('themeColors', () => {
  it('writes colors the way a host is told them', () => {
    expect(hexColor('#FFF')).toBe('#ffffff');
    expect(hexColor(' #1E2A3b ')).toBe('#1e2a3b');
    expect(hexColor('#11223380')).toBe('#112233');
    expect(hexColor('rgb(1, 2, 3)')).toBeUndefined();
    expect(hexColor('red')).toBeUndefined();
    expect(hexColor(undefined)).toBeUndefined();
  });

  it('keeps what a theme sets and leaves the rest to the terminal', () => {
    expect(
      themeColors({
        foreground: '#D6DEEB',
        background: '#011627',
        cursor: 'rgba(128, 164, 194, 0.5)',
        red: '#ef5350',
        brightBlue: '#82aaff',
        extendedAnsi: ['#000000', 'nope', '#00005f'],
      }),
    ).toEqual({
      foreground: '#d6deeb',
      background: '#011627',
      palette: [
        { index: 1, color: '#ef5350' },
        { index: 12, color: '#82aaff' },
        { index: 16, color: '#000000' },
        { index: 18, color: '#00005f' },
      ],
    });
    expect(themeColors({})).toEqual({});
  });
});
