/**
 * What a terminal's programs are called, from what a Rex server tells of them:
 * the name a program was started by, and the title it set.
 */

/** A process as a Rex terminal describes it. */
export interface RexProcess {
  pid?: number;
  /** The file name of the executable, with links resolved: `vim.basic`, `python3.12`, a version number. */
  name?: string;
  /** The executable, with links resolved. */
  path?: string;
  /** The path it was started through, before links were resolved. */
  invoked_path?: string;
  /** Its first argument as it shows it now: `-zsh` for a login shell. */
  argv0?: string;
  /** For an interpreter, the script it runs, as the person named it. */
  script?: string;
  cwd?: string;
}

/** The process that set a terminal's title. */
export interface RexTitleOwner {
  pid?: number;
  name?: string;
}

const MAX_NAME_CHARS = 64;

const word = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/** The last part of a path, when it is a name a row can show. */
function lastPart(path: string | undefined): string | undefined {
  const name = path?.split('/').pop();
  return name && name.length <= MAX_NAME_CHARS ? name : undefined;
}

/**
 * What a program is called: the name it was started by. A program kept under
 * its version number and started through a link in a `bin` directory is
 * called after the link, and `vim.basic` is `vim`. Rex names them in this
 * order itself: the script of an interpreter, the first argument, the file.
 */
export function programName(process: RexProcess | null | undefined): string | undefined {
  if (!process) return undefined;
  const script = lastPart(word(process.script));
  if (script) return script;
  // A program may write anything over its arguments: `sshd: alice@pts/0`.
  const argument = word(process.argv0);
  const started = argument && !/[\s\p{Cc}]/u.test(argument) ? lastPart(argument.replace(/^-/, '')) : undefined;
  return started || lastPart(word(process.invoked_path)) || word(process.name)?.slice(0, MAX_NAME_CHARS);
}

/**
 * A mark a program puts ahead of its title to say how it stands: a turning
 * spinner, a star while it rests, a dot for unsaved work.
 */
const TITLE_MARK = /^[⠀-⣿✠-❋■-◿·•*]\s+(?=\S)/u;

/**
 * A terminal's title as a list shows it. The mark ahead of it is left out: a
 * list reads the title now and then, and would show whichever frame of a
 * spinner it happened to catch.
 */
export function plainTitle(title: unknown): string | undefined {
  return word(word(title)?.replace(TITLE_MARK, ''))?.slice(0, 300);
}

/** The shells whose prompt sets a title that only says where the shell is. */
const SHELLS = new Set([
  'sh',
  'ash',
  'bash',
  'busybox',
  'csh',
  'dash',
  'elvish',
  'fish',
  'ksh',
  'ksh93',
  'login',
  'mksh',
  'nu',
  'oksh',
  'pdksh',
  'powershell',
  'pwsh',
  'tcsh',
  'yash',
  'zsh',
]);

/**
 * Whether a title was set by a program run in the terminal, not by a shell
 * at its prompt. Only a server that says who set a title can tell.
 */
export function titleByProgram(owner: RexTitleOwner | null | undefined): boolean {
  const name = word(owner?.name)?.toLowerCase();
  if (!name) return false;
  // `zsh-5.9` is zsh.
  return !SHELLS.has(name) && !SHELLS.has(name.replace(/[-\d.]+$/, ''));
}
