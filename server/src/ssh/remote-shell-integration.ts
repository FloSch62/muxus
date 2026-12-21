import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  isSshError,
  type PtyRequest,
  type SessionOptions,
  type SftpClient,
  type SshChannel,
  type SshTransport,
} from './engine.js';
import { SHELL_CWD_REPORT, ZSHENV, ZSHRC } from '../local/shell-integration.js';
import { loginMessagesCommand, readLastLogin, type LastLogin } from './login-messages.js';
import { TERMINAL_DEFAULTS } from '../terminal-environment.js';

// The user id and the processor are what finding the last login takes: bash
// and zsh both set UID and MACHTYPE.
const SHELL_PROBE = `command printf '\\n__MUXUS_SHELL__=%s\\n__MUXUS_ZDOTDIR__=%s\\n__MUXUS_HOME__=%s\\n__MUXUS_UID__=%s\\n__MUXUS_MACHINE__=%s\\n' "\${SHELL-}" "\${ZDOTDIR-}" "\${HOME-}" "\${UID-}" "\${MACHTYPE-}"`;
const PROBE_TIMEOUT_MS = 5_000;
/**
 * How long a host that is known to answer the probe may stay silent. Such a
 * host has not started to swallow commands: the network has stalled, and the
 * answer comes once it is back. Only after this long does a shell open
 * without integration.
 */
const KNOWN_HOST_PROBE_TIMEOUT_MS = 60_000;
const MAX_PROBE_OUTPUT = 8 * 1024;

const ZPROFILE = `# Preserve login-zsh startup while ZDOTDIR points at the Muxus shim.
__muxus_shim="$ZDOTDIR"
if [[ -n "$MUXUS_USER_ZDOTDIR" ]]; then ZDOTDIR="$MUXUS_USER_ZDOTDIR"; else builtin unset ZDOTDIR; fi
if [[ -f "\${ZDOTDIR:-$HOME}/.zprofile" ]]; then builtin source "\${ZDOTDIR:-$HOME}/.zprofile"; fi
if [[ -n "$ZDOTDIR" ]]; then MUXUS_USER_ZDOTDIR="$ZDOTDIR"; else builtin unset MUXUS_USER_ZDOTDIR; fi
ZDOTDIR="$__muxus_shim"
builtin unset __muxus_shim
`;

// Runs last in bash and zsh startup, so the user's own rc files cannot undo
// it and nothing is typed into the shell (where it would echo and land in
// history).
const RESTORE_CWD = `
if [[ -n "\${MUXUS_RESTORE_CWD-}" ]]; then
  builtin cd -- "$MUXUS_RESTORE_CWD" 2>/dev/null ||
    builtin printf 'Muxus: could not restore the previous working directory.\\n'
fi
builtin unset MUXUS_RESTORE_CWD
`;

const REMOTE_ZSHRC = `${ZSHRC}${RESTORE_CWD}`;

const BASH_INIT = `# Muxus SSH shell integration. Reproduce login startup first.
if [[ -f /etc/profile ]]; then . /etc/profile; fi
if [[ -f "$HOME/.bash_profile" ]]; then
  . "$HOME/.bash_profile"
elif [[ -f "$HOME/.bash_login" ]]; then
  . "$HOME/.bash_login"
elif [[ -f "$HOME/.profile" ]]; then
  . "$HOME/.profile"
fi

if [[ $- == *i* && -z "$__muxus_integrated" ]]; then
  __muxus_integrated=1
${SHELL_CWD_REPORT}
  __muxus_prompt_mark() {
    local __muxus_status=$?
    printf '\\e]133;D;%s\\a' "$__muxus_status"
    __muxus_report_cwd
    printf '\\e]133;A\\a'
  }
  PS0="\\[\\e]133;C\\a\\]\${PS0-}"
  PROMPT_COMMAND="__muxus_prompt_mark\${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
fi
${RESTORE_CWD}`;

// A content-addressed directory makes the installed scripts immutable. Once
// the completion marker exists, future connections need only one SFTP stat
// instead of re-checking every parent and rewriting every file over the WAN.
const INTEGRATION_VERSION = createHash('sha256')
  .update(ZSHENV)
  .update(ZPROFILE)
  .update(REMOTE_ZSHRC)
  .update(BASH_INIT)
  .digest('hex')
  .slice(0, 12);
const INSTALL_COMPLETE = '.complete';

type SupportedShell = {
  path: string;
  kind: 'bash' | 'zsh';
  home: string;
  zdotdir?: string;
  /** The user's id and the shell's `MACHTYPE`, for the last login. */
  uid?: number;
  machine?: string;
};

/**
 * The server dropped the whole SSH transport while Muxus was attempting the
 * optional Unix shell-integration setup or transitioning to its plain-shell
 * fallback. ConnectionManager uses this narrow signal to redial once as a
 * plain console session; ordinary channel rejections remain ordinary errors.
 */
export class RemoteShellTransportLostError extends Error {
  constructor(readonly transportError?: Error) {
    super('SSH transport was lost during remote shell integration setup.');
    this.name = 'RemoteShellTransportLostError';
  }
}

/**
 * What the shell probe learned about one transport, shared by its shells.
 * `ranCommand`: the server ran the probe, so it runs commands at all.
 * `execRefused`: it answered the probe's exec with failure. Nokia SR OS then
 * holds that channel's slot until the connection closes, so later shells on
 * the transport skip the probe instead of spending another slot on it.
 * `knownToAnswer`: the host answered the probe, on this connection or on an
 * earlier one, so its silence is waited out as a stalled network. It is
 * cleared when the host stays silent through that wait as well.
 * `shell`: its whole answer, null for a shell Muxus does not integrate. A
 * login keeps its shell and home as long as the connection lasts, so later
 * shells go by it instead of probing again.
 */
export interface ShellProbeMemo {
  ranCommand: boolean;
  execRefused: boolean;
  knownToAnswer?: boolean;
  shell?: SupportedShell | null;
}

/**
 * Open a remote shell, adding OSC 133 integration for supported zsh/bash
 * hosts and falling back to a normal shell everywhere else. Transport-loss
 * observation spans both phases: some console servers close the probe channel
 * first and only disconnect the SSH transport while the plain shell opens.
 */
export async function openRemoteShell(
  transport: SshTransport,
  getSftp: () => Promise<SftpClient>,
  options: SessionOptions & { pty: PtyRequest },
  cwd?: string,
  probe?: ShellProbeMemo,
): Promise<SshChannel> {
  let transportLost = false;
  let transportError: Error | undefined;
  const stopWatching = transport.onClose((reason) => {
    transportLost = true;
    if (reason) transportError = new Error(reason);
  });
  try {
    const integrated = probe?.execRefused
      ? undefined
      : await tryOpenIntegratedRemoteShell(transport, getSftp, options, cwd, probe);
    if (integrated) return integrated;
    if (transportLost || transport.closed) throw new RemoteShellTransportLostError(transportError);

    try {
      return await transport.shell(options);
    } catch (error) {
      if (transportLost || transport.closed || isSshError(error, 'DISCONNECTED')) {
        throw new RemoteShellTransportLostError(
          transportError ?? (error instanceof Error ? error : undefined),
        );
      }
      throw error;
    }
  } finally {
    stopWatching();
  }
}

async function tryOpenIntegratedRemoteShell(
  transport: SshTransport,
  getSftp: () => Promise<SftpClient>,
  options: SessionOptions & { pty: PtyRequest },
  cwd?: string,
  probe?: ShellProbeMemo,
): Promise<SshChannel | undefined> {
  try {
    // Do not speculatively open SFTP against console appliances. Many expose
    // only a plain shell channel and some disconnect the whole transport when
    // an unsupported subsystem is requested.
    const shell = probe?.shell === undefined ? await probeShell(transport, probe) : probe.shell;
    if (!shell) return undefined;
    const sftp = await getSftp();
    // The last login has to be read before the terminal session opens, which
    // is when sshd records this one in its place.
    const [root, lastLogin] = await Promise.all([
      installIntegration(sftp, shell),
      readLastLogin(sftp, shell),
    ]);
    return await transport.exec(
      remoteShellCommand(shell, root, cwd, options.env, lastLogin),
      options,
    );
  } catch {
    return undefined;
  }
}

export function parseShellProbe(output: string): SupportedShell | undefined {
  const shellPath = /^__MUXUS_SHELL__=([^\r\n]+)$/m.exec(output)?.[1]?.trim();
  if (!shellPath || shellPath.includes('\0')) return undefined;
  const name = path.posix.basename(shellPath);
  if (name !== 'bash' && name !== 'zsh') return undefined;
  const home = /^__MUXUS_HOME__=(\/[^\r\n]*)$/m.exec(output)?.[1]?.trim();
  if (!home || home.includes('\0')) return undefined;
  const zdotdir = /^__MUXUS_ZDOTDIR__=([^\r\n]*)$/m.exec(output)?.[1]?.trim();
  const uid = /^__MUXUS_UID__=(\d{1,10})$/m.exec(output)?.[1];
  const machine = /^__MUXUS_MACHINE__=([\w.-]+)$/m.exec(output)?.[1];
  return {
    path: shellPath,
    kind: name,
    home,
    ...(zdotdir ? { zdotdir } : {}),
    ...(uid ? { uid: Number(uid) } : {}),
    ...(machine ? { machine } : {}),
  };
}

/**
 * The exec command for an integrated shell. It first prints what sshd says
 * at a login and keeps to itself when a session has a command: the message
 * of the day and, if it could be read, the last login. `cwd` is the
 * directory a reconnecting tab was last in; the startup files change into it.
 * Most servers drop the terminal environment requests. Export only the
 * terminal settings here, never arbitrary SendEnv or SetEnv entries.
 */
export function remoteShellCommand(
  shell: SupportedShell,
  root: string,
  cwd?: string,
  env?: Readonly<Record<string, string>>,
  lastLogin?: LastLogin,
): string {
  const executable = quoteShellWord(shell.path);
  const restoreCwd =
    cwd?.startsWith('/') && !cwd.includes('\0')
      ? `export MUXUS_RESTORE_CWD=${quoteShellWord(cwd)}; `
      : '';
  const messages = loginMessagesCommand(lastLogin);
  let exports = restoreCwd;
  for (const [name, fallback] of Object.entries(TERMINAL_DEFAULTS)) {
    const value = env?.[name];
    if (value === undefined || value.includes('\0')) continue;
    // Keep an existing setting on the host when supplying a default.
    // Explicit overrides from the SSH config are passed through verbatim.
    const quoted = quoteShellWord(value);
    const assignment = value === fallback ? `\${${name}-${quoted}}` : quoted;
    exports += `export ${name}=${assignment}; `;
  }
  if (shell.kind === 'bash') {
    return `${messages}${exports}exec ${executable} --noprofile --rcfile ${quoteShellWord(path.posix.join(root, 'bash-init.bash'))} -i`;
  }

  const userZdotdir = shell.zdotdir
    ? `export MUXUS_USER_ZDOTDIR=${quoteShellWord(shell.zdotdir)}; `
    : 'unset MUXUS_USER_ZDOTDIR; ';
  return `${messages}${exports}${userZdotdir}export ZDOTDIR=${quoteShellWord(path.posix.join(root, 'zsh'))}; exec ${executable} -l`;
}

async function probeShell(
  transport: SshTransport,
  memo?: ShellProbeMemo,
): Promise<SupportedShell | undefined> {
  let channel: SshChannel;
  try {
    channel = await transport.exec(SHELL_PROBE);
  } catch (error) {
    if (memo && isSshError(error, 'EXEC_REFUSED')) memo.execRefused = true;
    return undefined;
  }

  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const shell = parseShellProbe(output);
      // Any shell printed the marker, even one Muxus does not integrate.
      if (memo && /^__MUXUS_SHELL__=/m.test(output)) {
        memo.ranCommand = true;
        memo.knownToAnswer = true;
        // The probe's last line, so nothing of the answer is missing.
        if (/^__MUXUS_MACHINE__=.*$/m.test(output)) memo.shell = shell ?? null;
      }
      resolve(shell);
    };
    const timer = setTimeout(
      () => {
        // Silent through the longer wait too: whatever it was, it answers no more.
        if (memo) memo.knownToAnswer = false;
        channel.destroy();
        finish();
      },
      memo?.knownToAnswer ? KNOWN_HOST_PROBE_TIMEOUT_MS : PROBE_TIMEOUT_MS,
    );
    timer.unref();
    channel.on('data', (chunk: Buffer | string) => {
      if (output.length < MAX_PROBE_OUTPUT) output += chunk.toString();
    });
    channel.once('close', finish);
    channel.once('error', finish);
  });
}

async function installIntegration(sftp: SftpClient, shell: SupportedShell): Promise<string> {
  const root = path.posix.join(
    shell.home,
    '.cache',
    'muxus',
    'shell-integration',
    INTEGRATION_VERSION,
  );
  const completePath = path.posix.join(root, INSTALL_COMPLETE);
  const complete = await sftp.stat(completePath).catch(() => undefined);
  if (complete?.isFile()) return root;

  const directories =
    shell.kind === 'zsh' ? [root, path.posix.join(root, 'zsh')] : [root];
  await ensureDirectories(sftp, directories);

  const files = shell.kind === 'zsh'
    ? [
        { path: path.posix.join(root, 'zsh', '.zshenv'), content: ZSHENV },
        { path: path.posix.join(root, 'zsh', '.zprofile'), content: ZPROFILE },
        { path: path.posix.join(root, 'zsh', '.zshrc'), content: REMOTE_ZSHRC },
      ]
    : [{ path: path.posix.join(root, 'bash-init.bash'), content: BASH_INIT }];
  await Promise.all(files.map((file) => sftp.writeFile(file.path, file.content, 0o600)));
  // Written last so interrupted installs are repaired on the next attempt.
  await sftp.writeFile(completePath, INTEGRATION_VERSION, 0o600);
  return root;
}

/** Create the folders that are missing; each of `directories` comes after its parent. */
async function ensureDirectories(sftp: SftpClient, directories: readonly string[]): Promise<void> {
  const folders: string[] = [];
  for (const directory of directories) {
    let current = '/';
    for (const part of path.posix.normalize(directory).split('/').filter(Boolean)) {
      current = path.posix.join(current, part);
      if (!folders.includes(current)) folders.push(current);
    }
  }
  const found = await Promise.all(folders.map((folder) => sftp.stat(folder).catch(() => undefined)));
  const missing = folders.filter((folder, index) => {
    const existing = found[index];
    if (existing && !existing.isDirectory()) throw new Error(`${folder} is not a directory`);
    return !existing;
  });
  // Sent parents first without waiting in between. A server that does not take
  // them in that order, or another terminal that creates them too, makes some
  // fail; those are created one after the other.
  const made = await Promise.allSettled(missing.map((folder) => sftp.mkdir(folder, 0o700)));
  for (const [index, folder] of missing.entries()) {
    if (made[index]!.status === 'fulfilled') continue;
    const attrs = await sftp.stat(folder).catch(() => undefined);
    if (!attrs?.isDirectory()) await sftp.mkdir(folder, 0o700);
  }
}

function quoteShellWord(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}
