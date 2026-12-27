/** The part of xterm's parser this needs; handlers registered last are asked first. */
export interface ReplyParser {
  registerCsiHandler(
    id: { prefix?: string; intermediates?: string; final: string },
    callback: (params: Array<number | number[]>) => boolean,
  ): { dispose(): void };
  registerDcsHandler(
    id: { prefix?: string; intermediates?: string; final: string },
    callback: (data: string, params: Array<number | number[]>) => boolean,
  ): { dispose(): void };
  registerOscHandler(ident: number, callback: (data: string) => boolean): { dispose(): void };
}

/**
 * Whether input xterm hands over is its answer to a picture a program sent
 * (the kitty graphics protocol answers every picture, not only a question),
 * which no key or paste produces. The server has answered already.
 */
export function isGraphicsReply(data: string): boolean {
  // oxlint-disable-next-line no-control-regex
  return /^(?:\x1b_G[^\x1b]*\x1b\\)+$/.test(data);
}

/**
 * Whether input has the form of an answer xterm gives a program, or of a focus
 * report. Shift+F3 has the form of a cursor position too, so what a key
 * produced is not to be asked about.
 */
export function isTerminalReply(data: string): boolean {
  return (
    isGraphicsReply(data) ||
    // oxlint-disable-next-line no-control-regex
    /^\x1b(?:\[(?:[IO]|\??\d+;\d+R|[?>][\d;]+c|\??\d+;\d+\$y|\?\d+u|[\d;]+t|\??[\d;]+n|\?[\d;]+S)|P[^\x1b]*\x1b\\|\](?:4|10|11|12);[^\x1b]*\x1b\\)$/.test(data)
  );
}

/** Window reports (`CSI Ps t`) that answer with the window's or the screen's size, state or title. */
const WINDOW_REPORTS = new Set([11, 13, 14, 15, 16, 18, 19, 20, 21]);

/**
 * Keep this terminal from answering a program's questions to it.
 *
 * A Rex server holds the terminal the program really talks to, and answers
 * what the program asks: which terminal it is, where the cursor stands, which
 * colors and modes are set. The questions still pass through the output this
 * window draws, and xterm would answer each a second time, as input the
 * program never expected. So in a Rex tab the questions are taken out before
 * xterm sees them; what the user types and clicks is sent as ever.
 */
export function muteTerminalReplies(parser: ReplyParser): { dispose(): void } {
  const swallow = () => true;
  const handlers = [
    // Device attributes: primary, secondary, tertiary.
    parser.registerCsiHandler({ final: 'c' }, swallow),
    parser.registerCsiHandler({ prefix: '>', final: 'c' }, swallow),
    parser.registerCsiHandler({ prefix: '=', final: 'c' }, swallow),
    // Status and cursor position reports.
    parser.registerCsiHandler({ final: 'n' }, swallow),
    parser.registerCsiHandler({ prefix: '?', final: 'n' }, swallow),
    // Mode requests (DECRQM).
    parser.registerCsiHandler({ intermediates: '$', final: 'p' }, swallow),
    parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, swallow),
    // The terminal's name and version.
    parser.registerCsiHandler({ prefix: '>', final: 'q' }, swallow),
    // The keyboard protocol's flags, and the graphics attributes.
    parser.registerCsiHandler({ prefix: '?', final: 'u' }, swallow),
    parser.registerCsiHandler({ prefix: '?', final: 'S' }, swallow),
    // Window reports; the other window operations (title stack) pass.
    parser.registerCsiHandler({ final: 't' }, (params) => {
      const first = params[0];
      return typeof first === 'number' && WINDOW_REPORTS.has(first);
    }),
    // Settings (DECRQSS) and terminfo capabilities (XTGETTCAP).
    parser.registerDcsHandler({ intermediates: '$', final: 'q' }, swallow),
    parser.registerDcsHandler({ intermediates: '+', final: 'q' }, swallow),
    // Colors are asked with `?` in place of a color; setting one passes.
    ...[4, 10, 11, 12].map((ident) => parser.registerOscHandler(ident, (data) => data.split(';').includes('?'))),
    // A program reading the clipboard asks the server's clipboard, not this window's.
    parser.registerOscHandler(52, (data) => data.split(';').at(-1) === '?'),
    // Which program states the terminal shows; the reports themselves pass.
    parser.registerOscHandler(7501, (data) => data.trimStart().startsWith('?')),
  ];
  return {
    dispose: () => {
      for (const handler of handlers) handler.dispose();
    },
  };
}
