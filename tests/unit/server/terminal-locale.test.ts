import { describe, expect, it } from 'vitest';
import { posixLocaleName, terminalLocale } from '../../../server/src/local/terminal-locale.js';

/** A Mac that has these locales and no others. */
const has =
  (...names: string[]) =>
  (name: string) =>
    names.includes(name);

describe('the name of a system locale', () => {
  it('is the one programs know it by', () => {
    expect(posixLocaleName('de-DE')).toBe('de_DE.UTF-8');
    expect(posixLocaleName('en_US')).toBe('en_US.UTF-8');
    expect(posixLocaleName(' pt-BR ')).toBe('pt_BR.UTF-8');
    expect(posixLocaleName('FIL-ph')).toBe('fil_PH.UTF-8');
    expect(posixLocaleName('es-419')).toBe('es_419.UTF-8');
  });

  it('leaves out the script and whatever follows the region', () => {
    expect(posixLocaleName('zh-Hans-CN')).toBe('zh_CN.UTF-8');
    expect(posixLocaleName('sr_Latn_RS')).toBe('sr_RS.UTF-8');
    expect(posixLocaleName('en-US@rg=dezzzz')).toBe('en_US.UTF-8');
    expect(posixLocaleName('de_AT@calendar=gregorian')).toBe('de_AT.UTF-8');
  });

  it('is missing for a locale without a region, and for none', () => {
    for (const locale of ['de', 'zh-Hans', 'de-DEU', 'C', 'POSIX', '../../etc', '', '  ', undefined]) {
      expect(posixLocaleName(locale), String(locale)).toBeUndefined();
    }
  });
});

describe('the locale of a local terminal', () => {
  it('is the system\'s on a Mac that started the app without one', () => {
    expect(terminalLocale({}, 'de-DE', 'darwin', has('de_DE.UTF-8'))).toEqual({ LANG: 'de_DE.UTF-8' });
    expect(terminalLocale({ PATH: '/usr/bin', TERM: 'xterm' }, 'ja-JP', 'darwin', has('ja_JP.UTF-8'))).toEqual({
      LANG: 'ja_JP.UTF-8',
    });
  });

  it('is UTF-8 characters alone for a language and region macOS has no locale for', () => {
    // English in Germany.
    expect(terminalLocale({}, 'en-DE', 'darwin', has('en_US.UTF-8', 'de_DE.UTF-8'))).toEqual({ LC_CTYPE: 'UTF-8' });
    expect(terminalLocale({}, 'de', 'darwin', () => true)).toEqual({ LC_CTYPE: 'UTF-8' });
    expect(terminalLocale({}, undefined, 'darwin', () => true)).toEqual({ LC_CTYPE: 'UTF-8' });
  });

  it('stays as it is when one is set, whatever it is', () => {
    for (const env of [{ LANG: 'C' }, { LC_ALL: 'POSIX' }, { LC_CTYPE: 'en_US.UTF-8' }, { LANG: 'fr_FR.ISO8859-1' }]) {
      expect(terminalLocale(env, 'de-DE', 'darwin', () => true), JSON.stringify(env)).toEqual({});
    }
  });

  it('takes an empty variable for one that is not set', () => {
    expect(terminalLocale({ LANG: '', LC_ALL: '', LC_CTYPE: undefined }, 'de-DE', 'darwin', () => true)).toEqual({
      LANG: 'de_DE.UTF-8',
    });
  });

  it('is not held back by variables that say nothing of characters', () => {
    expect(
      terminalLocale({ LC_MESSAGES: 'en_US.UTF-8', LC_TIME: 'de_DE.UTF-8' }, 'de-DE', 'darwin', () => true),
    ).toEqual({ LANG: 'de_DE.UTF-8' });
  });

  it('is left to the desktop session on Linux and to the console on Windows', () => {
    expect(terminalLocale({}, 'de-DE', 'linux', () => true)).toEqual({});
    expect(terminalLocale({}, 'de-DE', 'win32', () => true)).toEqual({});
  });
});
