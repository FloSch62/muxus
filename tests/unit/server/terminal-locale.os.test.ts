import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnLocalPty } from '../../../server/src/local/pty-manager.js';

// Types letters outside ASCII into a real zsh that a local terminal starts,
// and asks the shell how many characters it read. Opt-in: it needs zsh, and
// on macOS it relies on the locales the system ships.
const enabled = process.env.MUXUS_TERMINAL_LOCALE_SMOKE === '1';
const mac = process.platform === 'darwin';

const LETTERS = 'äöüÄÖÜß';
const LOCALE_VARIABLES = [
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'LC_COLLATE',
  'LC_MESSAGES',
  'LC_MONETARY',
  'LC_NUMERIC',
  'LC_TIME',
];

// oxlint-disable-next-line no-control-regex
const ANSI_CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;

interface Reading {
  /** How many characters the shell counted in the seven letters. */
  count: number;
  /** The line as the shell showed it while it was typed. */
  shown: string;
  lang: string;
  ctype: string;
}

/**
 * Starts the shell as the app does when its own environment has `locale` and
 * the system's locale is `systemLocale`, and types the letters into it.
 */
async function typeLetters(locale: Record<string, string>, systemLocale?: string): Promise<Reading> {
  for (const name of LOCALE_VARIABLES) vi.stubEnv(name, locale[name]);
  const { pty } = spawnLocalPty({ kind: 'local', shell: '/bin/zsh', args: ['-f'] }, 120, 24, undefined, systemLocale);
  let output = '';
  pty.onData((data) => {
    output += data;
  });
  const until = (pattern: RegExp) =>
    vi.waitFor(() => expect(output.replace(ANSI_CSI, '')).toMatch(pattern), { timeout: 15_000, interval: 50 });
  try {
    pty.write("PS1='ready> '\r");
    await until(/[\r\n]ready> $/);
    output = '';
    pty.write(`x='${LETTERS}'`);
    await until(/x='[^']+'/);
    const shown = output.replace(ANSI_CSI, '');
    pty.write('; print -r -- "read ${#x} LANG=${LANG-} LC_CTYPE=${LC_CTYPE-}."\r');
    await until(/read \d+ LANG=\S* LC_CTYPE=\S*\./);
    const [, count, lang, ctype] = /read (\d+) LANG=(\S*) LC_CTYPE=(\S*)\./.exec(output.replace(ANSI_CSI, ''))!;
    return { count: Number(count), shown, lang: lang!, ctype: ctype! };
  } finally {
    pty.kill();
  }
}

describe.runIf(enabled)('letters outside ASCII typed into a local shell', { timeout: 60_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  // What a shell without a locale runs in: the fault the locale is there for.
  it('are read byte by byte in the C locale, which stays when it was chosen', async () => {
    const reading = await typeLetters({ LANG: 'C' }, 'de-DE');
    expect(reading.count).not.toBe(LETTERS.length);
    expect(reading.shown).not.toContain(LETTERS);
    expect(reading).toMatchObject({ lang: 'C', ctype: '' });
  });

  it('are read as letters in a UTF-8 locale the app was started with', async () => {
    const lang = mac ? 'en_US.UTF-8' : 'C.UTF-8';
    const reading = await typeLetters({ LANG: lang }, 'de-DE');
    expect(reading.count).toBe(LETTERS.length);
    expect(reading.shown).toContain(LETTERS);
    expect(reading).toMatchObject({ lang, ctype: '' });
  });

  it.runIf(mac)('are read as letters on a Mac that started the app without a locale', async () => {
    const reading = await typeLetters({}, 'de-DE');
    expect(reading).toMatchObject({ lang: 'de_DE.UTF-8', ctype: '' });
    expect(reading.count).toBe(LETTERS.length);
    expect(reading.shown).toContain(LETTERS);
  });

  it.runIf(mac)('are read as letters where macOS has no locale for the language and region', async () => {
    for (const systemLocale of ['en-DE', undefined]) {
      const reading = await typeLetters({}, systemLocale);
      expect(reading, String(systemLocale)).toMatchObject({ lang: '', ctype: 'UTF-8' });
      expect(reading.count, String(systemLocale)).toBe(LETTERS.length);
      expect(reading.shown, String(systemLocale)).toContain(LETTERS);
    }
  });
});
