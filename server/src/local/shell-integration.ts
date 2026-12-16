import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Shell integration for local terminals: rc shims that report the command
 * lifecycle via OSC 133 (FinalTerm) — D;<exit code> when a command finishes,
 * C when one starts — which the client turns into failed-command marks in
 * the scrollbar, the same mechanism VS Code uses. The shims source the
 * user's own startup files first, so prompts and plugins are untouched.
 */

export const ZSHENV = `# Muxus shell integration bootstrap. Sources your own .zshenv unmodified,
# then returns to the shim so .zshrc can hook in.
__muxus_shim="$ZDOTDIR"
if [[ -n "$MUXUS_USER_ZDOTDIR" ]]; then ZDOTDIR="$MUXUS_USER_ZDOTDIR"; else builtin unset ZDOTDIR; fi
if [[ -f "\${ZDOTDIR:-$HOME}/.zshenv" ]]; then builtin source "\${ZDOTDIR:-$HOME}/.zshenv"; fi
if [[ -n "$ZDOTDIR" ]]; then MUXUS_USER_ZDOTDIR="$ZDOTDIR"; else builtin unset MUXUS_USER_ZDOTDIR; fi
ZDOTDIR="$__muxus_shim"
builtin unset __muxus_shim
`;

/** Prompt hook shared by local and remote bash/zsh integrations. The value
 * follows VS Code's OSC 133/633 property escaping for backslashes and the
 * protocol's semicolon separator. */
export const SHELL_CWD_REPORT = `  __muxus_report_cwd() {
    local __muxus_cwd="$PWD"
    __muxus_cwd="\${__muxus_cwd//\\\\/\\\\\\\\}"
    __muxus_cwd="\${__muxus_cwd//;/\\\\x3b}"
    builtin printf '\\e]133;P;Cwd=%s\\a' "$__muxus_cwd"
  }
`;

/** Read by login shells only, which is how WSL starts one. */
const ZPROFILE = ZSHENV.replaceAll('.zshenv', '.zprofile').replace(
  '# then returns to the shim so .zshrc can hook in.',
  '# then returns to the shim for .zshrc.',
);

export const ZSHRC = `# Muxus shell integration. Your .zshrc runs first, unmodified.
if [[ -n "$MUXUS_USER_ZDOTDIR" ]]; then ZDOTDIR="$MUXUS_USER_ZDOTDIR"; else builtin unset ZDOTDIR; fi
builtin unset MUXUS_USER_ZDOTDIR
if [[ -f "\${ZDOTDIR:-$HOME}/.zshrc" ]]; then builtin source "\${ZDOTDIR:-$HOME}/.zshrc"; fi

if [[ -o interactive && -z "$__muxus_integrated" ]]; then
  builtin typeset -g __muxus_integrated=1
  builtin autoload -Uz add-zsh-hook
${SHELL_CWD_REPORT}
  __muxus_precmd() {
    local __muxus_status=$?
    builtin printf '\\e]133;D;%s\\a' "$__muxus_status"
    __muxus_report_cwd
    builtin printf '\\e]133;A\\a'
  }
  __muxus_preexec() {
    builtin printf '\\e]133;C\\a'
  }
  add-zsh-hook precmd __muxus_precmd
  add-zsh-hook preexec __muxus_preexec
fi
`;

const BASH_INIT = `# Muxus shell integration. Your normal startup files run first, unmodified.
if [[ -f /etc/bash.bashrc ]]; then . /etc/bash.bashrc; fi
if [[ -f "$HOME/.bashrc" ]]; then . "$HOME/.bashrc"; fi

if [[ $- == *i* && -z "$__muxus_integrated" ]]; then
  __muxus_integrated=1
${SHELL_CWD_REPORT}
  __muxus_prompt_mark() {
    local __muxus_status=$?
    printf '\\e]133;D;%s\\a' "$__muxus_status"
    __muxus_report_cwd
    printf '\\e]133;A\\a'
  }
  # PS0 expands once per executed command (never for an empty prompt), which
  # makes it a preexec without the DEBUG-trap fragility.
  PS0="\\[\\e]133;C\\a\\]\${PS0-}"
  PROMPT_COMMAND="__muxus_prompt_mark\${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
fi
`;

const FILES: ReadonlyArray<{ rel: string; content: string }> = [
  { rel: 'zsh/.zshenv', content: ZSHENV },
  { rel: 'zsh/.zprofile', content: ZPROFILE },
  { rel: 'zsh/.zshrc', content: ZSHRC },
  { rel: 'bash-init.bash', content: BASH_INIT },
];

/** Write the shim files under `root` (idempotent). */
export function writeIntegrationFiles(root: string): void {
  mkdirSync(path.join(root, 'zsh'), { recursive: true, mode: 0o700 });
  for (const { rel, content } of FILES) {
    writeFileSync(path.join(root, rel), content, { mode: 0o644 });
  }
}

let cachedRoot: string | null | undefined;

/** Shim directory (written once per process); null when unavailable. */
export function integrationRoot(): string | null {
  if (cachedRoot !== undefined) return cachedRoot;
  try {
    const base = process.env.XDG_CACHE_HOME?.trim() || path.join(os.homedir(), '.cache');
    const root = path.join(base, 'muxus', 'shell-integration');
    writeIntegrationFiles(root);
    cachedRoot = root;
  } catch {
    cachedRoot = null;
  }
  return cachedRoot;
}

export interface ShellIntegration {
  /** Go before the profile's own arguments. */
  args: string[];
  /** Go after the profile's own arguments. */
  lastArgs?: string[];
  env: Record<string, string>;
}

// cmd.exe expands $E to ESC and $P to its current drive and directory every
// time it draws a prompt. Prefixing the user's prompt with this invisible OSC
// property gives Windows local terminals the same live cwd reports as the
// bash/zsh shims without replacing the visible prompt.
const CMD_CWD_PROMPT_PREFIX = '$E]133;P;CwdRaw=$P$E' + '\\';

// What a wrapped PowerShell function does before the function it stands for.
// The report goes out through the host, which writes Unicode: `[Console]`
// would turn every character outside the console's code page into `?`. Only a
// folder on disk is reported, not a registry key or a certificate store. The
// wrapped function then finds `$?` as it would have without the wrapper.
const POWERSHELL_REPORT_CWD = [
  `$__muxus_ok = $?;`,
  `try {`,
  `$__muxus_at = $ExecutionContext.SessionState.Path.CurrentLocation;`,
  `if ($__muxus_at.Provider.Name -eq 'FileSystem') {`,
  String.raw`$Host.UI.Write([string][char]27 + ']133;P;Cwd=' + $__muxus_at.ProviderPath.Replace('\', '\\').Replace(';', '\x3b') + [char]7)`,
  `}`,
  `} catch {};`,
  `if (-not $__muxus_ok) { Write-Error '' -ErrorAction Ignore };`,
].join(' ');

/**
 * PowerShell has no startup file to redirect and no prompt variable: it gets
 * this as its startup command, which runs after the user's profile. So the
 * prompt wrapped here is the one the profile left, a prompt theme's included,
 * and it draws as before: what it returns is passed on untouched.
 *
 * The folder is reported from the prompt and from the line reader, because
 * each is a function something else may replace later: a prompt theme started
 * in the session takes the prompt, importing PSReadLine again takes the line
 * reader. One of the two is enough. A profile that is loaded again and does
 * both leaves neither, and the folder is no longer followed.
 *
 * A session whose language mode is restricted may not call into the host, and
 * is left alone.
 *
 * Passed inline rather than as a file: a script file would not run under the
 * execution policy Windows PowerShell starts with.
 */
export const POWERSHELL_CWD_REPORT = [
  `if ($ExecutionContext.SessionState.LanguageMode -eq 'FullLanguage') {`,
  `if ($function:prompt) {`,
  `$global:__muxus_prompt = $function:prompt;`,
  `function global:prompt { ${POWERSHELL_REPORT_CWD} & $global:__muxus_prompt }`,
  `};`,
  `if ($function:PSConsoleHostReadLine) {`,
  `$global:__muxus_readline = $function:PSConsoleHostReadLine;`,
  `function global:PSConsoleHostReadLine { [System.Diagnostics.DebuggerHidden()] param() ${POWERSHELL_REPORT_CWD} & $global:__muxus_readline }`,
  `}`,
  `}`,
].join(' ');

/**
 * PowerShell's parameters that leave it the interactive shell it is without
 * them: the name, the shortest spelling PowerShell accepts for it, and whether
 * a value follows.
 */
const POWERSHELL_SHELL_PARAMETERS: ReadonlyArray<readonly [name: string, shortest: string, value: boolean]> = [
  ['nologo', 'nol', false],
  ['noprofile', 'nop', false],
  ['noexit', 'noe', false],
  ['login', 'l', false],
  ['interactive', 'i', false],
  ['noprofileloadtime', 'noprofileloadtime', false],
  ['sta', 'sta', false],
  ['mta', 'mta', false],
  ['executionpolicy', 'ex', true],
  ['ep', 'ep', true],
  ['workingdirectory', 'wo', true],
  ['wd', 'wd', true],
];

/**
 * Whether a startup command can follow these arguments. PowerShell reads
 * everything after `-Command` as the command, and runs one command or one
 * file: a profile that names its own, or passes anything not known here to
 * leave the shell as it is, starts the way it was written.
 */
export function powershellTakesStartupCommand(args: readonly string[]): boolean {
  for (let index = 0; index < args.length; index++) {
    const key = /^(?:--|[-/])(.+)$/.exec(args[index]!)?.[1]?.toLowerCase();
    const parameter =
      key === undefined
        ? undefined
        : POWERSHELL_SHELL_PARAMETERS.find(
            ([name, shortest]) => name.startsWith(key) && key.length >= shortest.length,
          );
    if (!parameter) return false;
    if (parameter[2] && ++index >= args.length) return false;
  }
  return true;
}

const POWERSHELL = /^(?:pwsh|pwsh-preview|powershell)(?:\.exe)?$/;

/** Spawn arguments and env that switch integration on for a given shell.
 *  Unrecognized shells spawn untouched (fish emits OSC 133 on its own).
 *  `ownArgs` are the arguments the profile itself passes to the shell. */
export function shellIntegration(
  shell: string,
  baseEnv: NodeJS.ProcessEnv,
  root: string | null = integrationRoot(),
  platform: NodeJS.Platform = process.platform,
  ownArgs: readonly string[] = [],
): ShellIntegration {
  const none: ShellIntegration = { args: [], env: {} };
  const name = platform === 'win32' ? path.win32.basename(shell).toLowerCase() : path.basename(shell);
  if (platform === 'win32') {
    if (POWERSHELL.test(name)) {
      if (!powershellTakesStartupCommand(ownArgs)) return none;
      return { args: [], lastArgs: ['-NoExit', '-Command', POWERSHELL_CWD_REPORT], env: {} };
    }
    if (name !== 'cmd' && name !== 'cmd.exe') return none;
    return {
      args: [],
      env: { PROMPT: `${CMD_CWD_PROMPT_PREFIX}${baseEnv.PROMPT || '$P$G'}` },
    };
  }
  if (!root) return none;
  if (name === 'zsh') {
    const env: Record<string, string> = { ZDOTDIR: path.join(root, 'zsh') };
    const userZdotdir = baseEnv.ZDOTDIR?.trim();
    if (userZdotdir) env.MUXUS_USER_ZDOTDIR = userZdotdir;
    return { args: [], env };
  }
  if (name === 'bash') {
    return { args: ['--init-file', path.join(root, 'bash-init.bash')], env: {} };
  }
  return none;
}
