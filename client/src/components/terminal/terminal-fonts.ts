import { TERMINAL_BOX_FONT, TERMINAL_SYMBOL_FONT } from '../../state/prefs.js';

const TEXT_SAMPLE = '[15:58:10] root@rocker1:~';

/**
 * Load the selected text face and the bundled box-drawing and symbol faces.
 * Webfonts load lazily, and xterm measures its cells with what is there.
 */
export async function loadTerminalFonts(fontSize: number, fontStack: string): Promise<void> {
  await Promise.all([
    document.fonts.load(`${fontSize}px ${fontStack}`, TEXT_SAMPLE),
    // Bold resolves to a separate face (JetBrains Mono 500, synthesized up).
    document.fonts.load(`bold ${fontSize}px ${fontStack}`, TEXT_SAMPLE),
    document.fonts.load(`${fontSize}px ${TERMINAL_BOX_FONT}`, '\u2500\u2588'),
    document.fonts.load(`${fontSize}px ${TERMINAL_SYMBOL_FONT}`, '\ue0b0\uf015\uf31b\u276f'),
  ]);
}
