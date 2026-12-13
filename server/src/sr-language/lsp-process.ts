import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

/** How a language server program is started. */
export interface LspCommand {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

interface Pending {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const REQUEST_TIMEOUT_MS = 60_000;

/**
 * A language server on stdin/stdout: JSON-RPC with Content-Length framing.
 * Requests the server sends itself (a refresh, a configuration question)
 * are answered with null; notifications go to `onNotification`.
 */
export class LspProcess {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private input: Buffer = Buffer.alloc(0);
  private exited = false;
  /** The last lines the program wrote to stderr, for the message when it fails. */
  private stderrTail = '';

  onNotification: (method: string, params: unknown) => void = () => undefined;
  onExit: (code: number | null, signal: NodeJS.Signals | null, stderr: string) => void = () => undefined;

  constructor(command: LspCommand) {
    this.child = spawn(command.command, command.args, {
      env: command.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child.stdout.on('data', (chunk: Buffer) => this.receive(chunk));
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderrTail = (this.stderrTail + chunk.toString('utf8')).slice(-4000);
    });
    // A write after the program died is reported by the exit, not as a crash of Muxus.
    this.child.stdin.on('error', () => undefined);
    this.child.on('error', (error) => this.finish(null, null, error.message));
    this.child.on('exit', (code, signal) => this.finish(code, signal, this.stderrTail));
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get alive(): boolean {
    return !this.exited;
  }

  private finish(code: number | null, signal: NodeJS.Signals | null, stderr: string): void {
    if (this.exited) return;
    this.exited = true;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error('The language server stopped.'));
      this.pending.delete(id);
    }
    this.onExit(code, signal, stderr);
  }

  private write(message: Record<string, unknown>): void {
    if (this.exited) return;
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }), 'utf8');
    this.child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
    this.child.stdin.write(body);
  }

  request<T = unknown>(method: string, params: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    if (this.exited) return Promise.reject(new Error('The language server is not running.'));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The language server did not answer ${method}.`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (result: unknown) => void, reject, timer });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.write({ method, params });
  }

  /** Ask it to stop, then make sure it does. */
  async stop(graceMs = 1_000): Promise<void> {
    if (this.exited) return;
    const exited = new Promise<void>((resolve) => this.child.once('exit', () => resolve()));
    try {
      await this.request('shutdown', null, graceMs);
      this.notify('exit', null);
    } catch {
      // Killed below.
    }
    const timer = setTimeout(() => this.child.kill('SIGKILL'), graceMs);
    await exited;
    clearTimeout(timer);
  }

  kill(): void {
    if (!this.exited) this.child.kill('SIGKILL');
  }

  private receive(chunk: Buffer): void {
    this.input = this.input.length === 0 ? chunk : Buffer.concat([this.input, chunk]);
    for (;;) {
      const headerEnd = this.input.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const header = this.input.subarray(0, headerEnd).toString('ascii');
      const length = Number(/content-length:\s*(\d+)/i.exec(header)?.[1]);
      if (!Number.isFinite(length)) {
        // Not a frame: drop the header and look for the next one.
        this.input = this.input.subarray(headerEnd + 4);
        continue;
      }
      if (this.input.length < headerEnd + 4 + length) return;
      const body = this.input.subarray(headerEnd + 4, headerEnd + 4 + length).toString('utf8');
      this.input = this.input.subarray(headerEnd + 4 + length);
      let message: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { message?: string } };
      try {
        message = JSON.parse(body);
      } catch {
        continue;
      }
      this.dispatch(message);
    }
  }

  private dispatch(message: {
    id?: number | string;
    method?: string;
    params?: unknown;
    result?: unknown;
    error?: { message?: string };
  }): void {
    if (message.method) {
      if (message.id !== undefined) this.write({ id: message.id, result: null });
      this.onNotification(message.method, message.params);
      return;
    }
    if (typeof message.id !== 'number') return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(message.error.message ?? 'The language server refused the request.'));
    else pending.resolve(message.result ?? null);
  }
}
