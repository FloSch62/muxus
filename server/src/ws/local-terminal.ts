import { wslLaunch, type LocalProfile } from '@muxus/shared';
import type { AppContext } from '../app.js';
import type { ConnectIo } from '../ssh/connection-manager.js';
import {
  localShellPromptReady,
  localStartupInput,
  profileStartingIn,
  ptyStartFailure,
  spawnLocalPty,
} from '../local/pty-manager.js';
import { ptyEndings } from '../local/pty-endings.js';
import type { WslSession } from '../local/wsl.js';
import {
  WSL_BOOT_NOTICE_MS,
  type TerminalSession,
  terminalOutput,
  sendControl,
} from './terminal-channel.js';

/** `folder` is where the shell starts when it was split from another terminal: the folder of that one. */
export async function attachLocalTerminal(
  session: TerminalSession,
  ctx: AppContext,
  io: ConnectIo,
  asked: LocalProfile,
  cols: number,
  rows: number,
  folder?: string,
): Promise<void> {
  const { socket, control, recorder } = session;
  // A shell in a distribution, or a container, pod or console entered from inside one.
  const launch = process.platform === 'win32' ? wslLaunch(asked) : undefined;
  let wsl: WslSession | undefined;
  if (launch) {
    // A running distribution answers at once; a stopped one boots first. So does one whose
    // tab comes back with the window: the shells that were open are open again.
    const booting = setTimeout(
      () => io.status(`Starting ${launch.distribution ?? 'WSL'} …`, { transient: true }),
      WSL_BOOT_NOTICE_MS,
    );
    try {
      wsl = await ctx.wsl.prepare(asked.environment ? { ...launch, command: true } : launch);
    } finally {
      clearTimeout(booting);
    }
    if (socket.readyState !== socket.OPEN) return;
    // While the tab is open the distribution runs anyway, and what it keeps is read live.
    if (wsl) socket.once('close', ctx.wsl.use(wsl.distribution));
  }
  const profile = await profileStartingIn(asked, folder, wsl?.distribution);
  if (socket.readyState !== socket.OPEN) return;
  // In WSL the folder is one of the distribution, and the shell is told to start there.
  const startsIn = wsl && profile !== asked && folder ? folder : wsl?.cwd;
  const { pty, shell } = spawnLocalPty(profile, cols, rows, wsl, ctx.config.systemLocale);
  let startupInput = localStartupInput(profile.startupCommand);
  let startupOutput = '';
  const write = (data: Buffer) => pty.write(data.toString('utf8'));
  session.setInput(write, async (data) => { write(data); });
  control.onMessage = (msg) => {
    if (msg.op === 'resize') pty.resize(msg.cols, msg.rows);
  };
  // The PTY hands over about half a kilobyte at a time: what one turn of the event
  // loop reads goes on together, and the socket gathers a flood into larger frames.
  // A window or a session history that falls behind pauses the shell, as it pauses
  // every other transport.
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  // node-pty discards buffered data 200 ms after the shell exits. Drain
  // a closed shell to the end even when the renderer is still behind.
  const output = terminalOutput(socket, recorder, pty, () => !processExists(pty.pid));
  const flushOutput = () => {
    if (pendingBytes === 0) return;
    const chunk = pending.length === 1 ? pending[0]! : Buffer.concat(pending, pendingBytes);
    pending = [];
    pendingBytes = 0;
    output.send(chunk);
  };
  pty.onData((data) => {
    const chunk = Buffer.from(data, 'utf8');
    recorder.output(chunk);
    if (pendingBytes === 0) setImmediate(flushOutput);
    pending.push(chunk);
    pendingBytes += chunk.length;
    if (startupInput) {
      startupOutput = `${startupOutput}${data}`.slice(-8192);
      if (localShellPromptReady(startupOutput)) {
        const input = startupInput;
        startupInput = undefined;
        startupOutput = '';
        pty.write(input);
      }
    }
  });
  pty.onExit(({ exitCode }) => {
    flushOutput();
    const failure = ptyStartFailure({ pid: pty.pid, exitCode, shell, cwd: profile.cwd });
    recorder.end(failure ? 'failed' : 'completed');
    const end = (message?: string) => {
      sendControl(socket, {
        op: 'exit',
        code: exitCode,
        ...(message ? { message } : {}),
        reason: failure ? 'failed' : 'completed',
      });
      socket.close();
    };
    if (failure) {
      end(failure);
      return;
    }
    // Stopping a distribution ends its shells with a status that does not say so.
    if (!wsl || exitCode === 0) end();
    else {
      const { distribution } = wsl;
      void ctx.wsl
        .isRunning(distribution)
        .then((running) => end(running ? undefined : `“${distribution}” was stopped.`), () => end());
    }
  });
  socket.on('close', () => {
    // ConPTY waits for its output to drain when it is closed.
    if (output.close()) pty.resume();
    ptyEndings.end(pty);
  });
  sendControl(socket, {
    op: 'ready',
    connId: `local-${process.pid}`,
    // A container's paths are its own, not those of the distribution it is entered from.
    ...(wsl && startsIn && !profile.environment
      ? { wsl: { distribution: wsl.distribution, home: wsl.home, cwd: startsIn } }
      : {}),
  });
}

/** Signal 0 only asks whether the process is still there. */
function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the shell became another user (su -), but it is still running.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
