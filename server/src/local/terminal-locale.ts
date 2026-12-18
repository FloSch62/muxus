import { existsSync } from 'node:fs';

/** What decides how a program reads characters, the strongest first. */
const CHARACTER_LOCALE = ['LC_ALL', 'LC_CTYPE', 'LANG'] as const;

/** macOS keeps one folder here for each locale it has. */
const MACOS_LOCALES = '/usr/share/locale';

/**
 * A system locale such as `de-DE`, `zh-Hans-CN` or `en_US@rg=dezzzz` under the
 * name programs know it by: `de_DE.UTF-8`. Nothing for one without a region.
 */
export function posixLocaleName(systemLocale: string | undefined): string | undefined {
  const match = /^([a-z]{2,3})(?:[-_][a-z]{4})?[-_]([a-z]{2}|\d{3})(?![a-z\d])/i.exec(systemLocale?.trim() ?? '');
  if (!match) return undefined;
  return `${match[1]!.toLowerCase()}_${match[2]!.toUpperCase()}.UTF-8`;
}

function macosLocaleInstalled(name: string): boolean {
  return existsSync(`${MACOS_LOCALES}/${name}`);
}

/**
 * The locale a local terminal is given when it would start without one.
 *
 * macOS starts an app from the Finder or the Dock with no locale variables,
 * and a shell without them takes every byte for a character of its own: `Ä`
 * and `ß` cannot be typed, and an editor shows a `?` for each byte of a letter
 * outside ASCII. Terminal gives its shells the system's locale for that
 * reason, and so does this: `LANG`, or only `LC_CTYPE=UTF-8` for a language
 * and region macOS has no locale for, such as English in Germany. A locale
 * that is set already stays, whatever it is. Elsewhere the desktop session
 * sets one for every program it starts.
 */
export function terminalLocale(
  env: Readonly<Record<string, string | undefined>>,
  systemLocale: string | undefined,
  platform: NodeJS.Platform = process.platform,
  installed: (name: string) => boolean = macosLocaleInstalled,
): Record<string, string> {
  if (platform !== 'darwin') return {};
  if (CHARACTER_LOCALE.some((name) => env[name])) return {};
  const name = posixLocaleName(systemLocale);
  return name && installed(name) ? { LANG: name } : { LC_CTYPE: 'UTF-8' };
}
