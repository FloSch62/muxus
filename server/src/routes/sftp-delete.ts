import path from 'node:path/posix';
import type { FileClient as SftpClient } from '../ssh/engine.js';
import { HttpProblem } from '../util/errors.js';
import { entryType } from './sftp-upload.js';

/** Directory-tree deletes stop after this many entries — runaway guard. */
const MAX_RECURSIVE_DELETE = 10_000;
/** How many requests of a deletion wait for their answers at once. */
const REQUESTS = 32;
/** How many branches of the tree are walked at once; each has a folder open while it lists it. */
const BRANCHES = 4;

/**
 * Remove a folder and everything in it, children before their folder. Links
 * are removed, not followed. The tree is walked depth first and counted on the
 * way, so past the limit what was counted is gone and the rest is untouched.
 * A failure is reported once the requests under way have been answered.
 */
export async function deleteTree(sftp: SftpClient, root: string): Promise<void> {
  const requests = new Requests(() => failure !== undefined);
  let remaining = MAX_RECURSIVE_DELETE;
  let branches = 1;
  let refused = false;
  let failure: { error: unknown } | undefined;
  const fail = (error: unknown) => {
    failure ??= { error };
  };

  /** Whether the folder is gone. It never rejects: what fails goes to `fail`. */
  const remove = async (dir: string): Promise<boolean> => {
    const inside: Promise<boolean>[] = [];
    let seen = true;
    const branch = async (child: string) => {
      branches++;
      try {
        return await remove(child);
      } finally {
        branches--;
      }
    };
    try {
      const listing = await requests.send(() => sftp.readdir(dir));
      for (const item of listing) {
        if (item.filename === '.' || item.filename === '..') continue;
        if (!failure && !refused && --remaining < 0) refused = true;
        if (failure || refused) {
          seen = false;
          break;
        }
        const child = path.join(dir, item.filename);
        if (entryType(item.attrs.mode ?? 0) === 'dir') {
          // With every branch busy the folder is this one's to walk, which keeps the walk deep, not wide.
          if (branches < BRANCHES) inside.push(branch(child));
          else if (!(await remove(child))) seen = false;
        } else {
          const { answer } = await requests.start(() => sftp.unlink(child));
          inside.push(answer.then(() => true, (error: unknown) => (fail(error), false)));
        }
      }
    } catch (error) {
      fail(error);
    }
    const emptied = (await Promise.all(inside)).every(Boolean);
    if (!seen || !emptied || failure) return false;
    try {
      await requests.send(() => sftp.rmdir(dir));
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  };

  await remove(root);
  if (failure) throw failure.error;
  if (refused) throw new HttpProblem(400, `refusing to delete more than ${MAX_RECURSIVE_DELETE} entries`);
}

/**
 * Sends requests several at a time. Some servers manage only one, as one that
 * allows a single open folder: a request that fails beside others is sent
 * again with nothing else under way, and if that helps, so are all that follow.
 */
class Requests {
  private running = 0;
  private started = 0;
  private limit = REQUESTS;
  private exclusive = false;
  private readonly waiting: Array<{ alone: boolean; go: () => void }> = [];

  constructor(private readonly stopped: () => boolean) {}

  /** Settles with the answer. */
  async send<T>(request: () => Promise<T>): Promise<T> {
    return (await this.start(request)).answer;
  }

  /** Settles once the request is on its way; `answer` follows. */
  async start<T>(request: () => Promise<T>): Promise<{ answer: Promise<T> }> {
    await this.turn(false);
    return { answer: this.answer(request) };
  }

  private async answer<T>(request: () => Promise<T>): Promise<T> {
    const count = ++this.started;
    const beside = this.running > 1;
    let failed: unknown;
    try {
      return await request();
    } catch (error) {
      if (!beside && this.started === count) throw error;
      failed = error;
    } finally {
      this.done();
    }
    await this.turn(true);
    try {
      if (this.stopped()) throw failed;
      const answer = await request();
      this.limit = 1;
      return answer;
    } finally {
      this.exclusive = false;
      this.done();
    }
  }

  private turn(alone: boolean): Promise<void> {
    return new Promise((go) => {
      if (alone) this.waiting.unshift({ alone, go });
      else this.waiting.push({ alone, go });
      this.next();
    });
  }

  private done(): void {
    this.running--;
    this.next();
  }

  private next(): void {
    for (let first = this.waiting[0]; first; first = this.waiting[0]) {
      if (this.exclusive || this.running >= (first.alone ? 1 : this.limit)) return;
      this.exclusive = first.alone;
      this.waiting.shift();
      this.running++;
      first.go();
    }
  }
}
