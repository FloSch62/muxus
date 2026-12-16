import { spawn } from 'node:child_process';
import { Duplex, PassThrough } from 'node:stream';
import { wslLaunch, type LocalProfile } from '@muxus/shared';
import { HOST_TOOL_PATH, shellProbeRunner, type ProbeRunner } from '../environments/probe-runner.js';
import type { RexHost } from '../rex/hosts.js';
import { RexError, type RexDial } from '../rex/protocol.js';
import { processTmuxOpen, type TmuxHost } from '../tmux/hosts.js';
import { wslExecutable } from './wsl.js';

/**
 * A WSL distribution as a host of its own: its tools, its Rex server and its
 * tmux are reached through `wsl.exe`, which runs one program in it and
 * carries that program's input and output. Nothing is installed in it.
 */
export interface WslTarget {
  distribution: string;
  /** The Linux user to act as; absent for the distribution's default user. */
  user?: string;
}

/** Names a distribution's connection, as an SSH connection's id names that. */
export function wslHostKey({ distribution, user }: WslTarget): string {
  return `wsl:${distribution.toLowerCase()}${user ? `:${user}` : ''}`;
}

/**
 * The distribution a local profile's kept session or workload is in, as far
 * as the profile says: undefined for one that is not a WSL launch, and
 * without a name for the default distribution.
 */
export function wslTargetOf(profile: Pick<LocalProfile, 'shell' | 'args'>): Partial<WslTarget> | undefined {
  const launch = wslLaunch(profile);
  if (!launch) return undefined;
  const at = launch.options.findIndex((option) => option === '-u' || option === '--user');
  const user = at >= 0 ? launch.options[at + 1] : undefined;
  return { ...(launch.distribution ? { distribution: launch.distribution } : {}), ...(user ? { user } : {}) };
}

/**
 * The `wsl.exe` arguments that run one program in a distribution. It starts
 * in the user's home folder: the folder Muxus itself runs in means nothing
 * there, and is where a new session's shell would otherwise open.
 */
export function wslExecArgs({ distribution, user }: WslTarget, argv: readonly string[]): string[] {
  return ['-d', distribution, ...(user ? ['-u', user] : []), '--cd', '~', '--exec', ...argv];
}

/** Probes in a distribution, fed to its `sh` as one script. */
export function wslProbeRunner(target: WslTarget): ProbeRunner {
  return shellProbeRunner(wslExecutable(), wslExecArgs(target, ['/bin/sh', '-s']));
}

const PYTHON_RELAY =
  'exec("import os,sys,socket,threading\\ns=socket.socket(socket.AF_UNIX)\\ns.connect(sys.argv[1])\\n' +
  'def up():\\n while 1:\\n  d=os.read(0,65536)\\n  if not d: break\\n  s.sendall(d)\\n s.shutdown(1)\\n' +
  'threading.Thread(target=up,daemon=True).start()\\n' +
  'while 1:\\n d=s.recv(65536)\\n if not d: break\\n while d: d=d[os.write(1,d):]\\n")';

const PERL_RELAY =
  '$s=IO::Socket::UNIX->new(Peer=>$ARGV[0]) or exit 1; binmode STDIN; binmode STDOUT; ' +
  '$r=IO::Select->new(\\*STDIN,$s); ' +
  'W: while(1){ for $h ($r->can_read){ $n=sysread($h,$b,65536); last W unless $n; ' +
  '$o=$h==$s?\\*STDOUT:$s; $w=0; ' +
  'while($w<$n){ $k=syswrite($o,$b,$n-$w,$w); last W unless defined $k; $w+=$k } } }';

/** The ways to carry a stream to a Unix socket, by the tool each takes. */
export const WSL_SOCKET_RELAYS = {
  socat: 'exec socat - "UNIX-CONNECT:$1"',
  // Rex's own bridge, there wherever a Rex server is.
  rex: 'exec rex --autostart=false __internal dial-stdio',
  python3: `exec python3 -c '${PYTHON_RELAY}' "$1"`,
  perl: `exec perl -MIO::Socket::UNIX -MIO::Select -e '${PERL_RELAY}' "$1"`,
} as const;

export type WslSocketRelay = keyof typeof WSL_SOCKET_RELAYS;

const RELAY_CHECKS: Record<WslSocketRelay, string> = {
  socat: 'command -v socat >/dev/null 2>&1',
  rex: 'rex --autostart=false __internal dial-stdio --help >/dev/null 2>&1',
  python3: 'command -v python3 >/dev/null 2>&1',
  perl: 'perl -MIO::Socket::UNIX -MIO::Select -e 1 >/dev/null 2>&1',
};

/** `sh` takes it as one argument, so it is one line. The socket is its first parameter. */
export function wslRelayScript(relays: readonly WslSocketRelay[] = ['socat', 'rex', 'python3', 'perl']): string {
  return [
    `${HOST_TOOL_PATH}; export PATH`,
    ...relays.map((relay) => `if ${RELAY_CHECKS[relay]}; then ${WSL_SOCKET_RELAYS[relay]}; fi`),
    'echo "nothing in this distribution can reach a Unix socket: install socat, python3 or perl" >&2; exit 127',
  ].join('; ');
}

/** How much of what a bridge program said is kept, to say why it ended. */
const MAX_COMPLAINT = 500;

/**
 * A program in a distribution as one stream: what is written is its input,
 * what it prints is read. Closing the stream ends the program.
 */
function wslStream(target: WslTarget, argv: readonly string[]): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const child = spawn(wslExecutable(), wslExecArgs(target, argv), {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, WSL_UTF8: '1' },
      windowsHide: true,
    });
    let complaint = '';
    child.stderr.on('data', (chunk: Buffer) => {
      if (complaint.length < MAX_COMPLAINT) complaint += chunk.toString('utf8');
    });
    child.stdin.on('error', () => undefined);
    child.once('error', (error) => reject(error));
    child.once('spawn', () => {
      // What it prints ends only once it is known how the program ended, so
      // that its own words for a failure reach whoever reads the stream.
      const printed = new PassThrough();
      child.stdout.pipe(printed, { end: false });
      const stream = Duplex.from({ writable: child.stdin, readable: printed });
      stream.on('error', () => undefined);
      stream.once('close', () => child.kill());
      child.once('close', (code) => {
        const said = complaint.replace(/\s+/g, ' ').trim().slice(0, MAX_COMPLAINT);
        if (code && said) stream.destroy(new Error(said));
        else printed.end();
      });
      resolve(stream);
    });
  });
}

/** Streams to a Rex socket in a distribution. */
export function wslRexDial(target: WslTarget, script = wslRelayScript()): (socket: string) => RexDial {
  return (socket) => async () => {
    try {
      return await wslStream(target, ['/bin/sh', '-c', script, 'muxus', socket]);
    } catch (error) {
      throw new RexError(
        `Could not reach the Rex socket ${socket} in ${target.distribution}: ${error instanceof Error ? error.message : String(error)}`,
        'connection',
      );
    }
  };
}

/** How Muxus reaches a distribution's Rex server. */
export function wslRexHost(target: WslTarget): RexHost {
  return { key: wslHostKey(target), run: wslProbeRunner(target), dial: wslRexDial(target) };
}

/** How Muxus reaches a distribution's tmux. */
export function wslTmuxHost(target: WslTarget): TmuxHost {
  return {
    key: wslHostKey(target),
    run: wslProbeRunner(target),
    open: processTmuxOpen(wslExecutable(), wslExecArgs(target, ['/bin/sh'])),
  };
}
