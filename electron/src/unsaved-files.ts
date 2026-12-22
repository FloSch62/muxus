import type { BrowserWindow } from 'electron';

/** What a page says to the question: it has it, and then what the person chose. */
export type UnsavedFilesReply = 'asking' | 'leave' | 'stay';

/** How long a page may take to say that it has the question before it counts as hung. */
const PAGE_ANSWERS_WITHIN_MS = 3000;

interface Question {
  leave: Promise<boolean>;
  answer(leave: boolean): void;
  since: number;
  /** The page has the question; until then it may be one that hangs. */
  taken: boolean;
}

type EditedWindow = Pick<BrowserWindow, 'isDestroyed' | 'close'> & {
  webContents: Pick<BrowserWindow['webContents'], 'id' | 'send'>;
};

/**
 * Windows whose files have edits that are not saved. What would take the text
 * away with the window asks its page first, which offers to save it.
 */
export class UnsavedFiles {
  private readonly edited = new Set<number>();
  /** Windows that were asked and may close, by the id of their page. */
  private readonly released = new Set<number>();
  private readonly questions = new Map<number, Question>();

  constructor(private readonly focus: (win: EditedWindow) => void) {}

  /** A page says whether it has edits that are not saved. */
  report(pageId: number, unsaved: boolean): void {
    if (unsaved) this.edited.add(pageId);
    else this.edited.delete(pageId);
  }

  reply(pageId: number, reply: UnsavedFilesReply): void {
    const question = this.questions.get(pageId);
    if (reply === 'asking') {
      if (question) question.taken = true;
    } else {
      question?.answer(reply === 'leave');
    }
  }

  /** The page is gone, and its files with it. */
  forget(pageId: number): void {
    this.edited.delete(pageId);
    this.released.delete(pageId);
    this.questions.get(pageId)?.answer(false);
  }

  holds(win: EditedWindow): boolean {
    return !win.isDestroyed() && this.edited.has(win.webContents.id) && !this.released.has(win.webContents.id);
  }

  /** Whether the text in a window may go with it, which the person is asked where there is any. */
  async mayLeave(win: EditedWindow): Promise<boolean> {
    if (!this.holds(win)) return true;
    const { id } = win.webContents;
    const open = this.questions.get(id);
    if (open) {
      // A page that hangs shows no question, and must not keep its window for good.
      if (!open.taken && Date.now() - open.since >= PAGE_ANSWERS_WITHIN_MS) open.answer(true);
      else this.focus(win);
      return open.leave;
    }
    let resolve!: (leave: boolean) => void;
    const leave = new Promise<boolean>((done) => (resolve = done));
    this.questions.set(id, {
      leave,
      answer: (answer) => {
        this.questions.delete(id);
        resolve(answer);
      },
      since: Date.now(),
      taken: false,
    });
    this.focus(win);
    win.webContents.send('muxus:unsaved-files-question');
    return leave;
  }

  /** One window after the other; the first one to stay keeps them all. */
  async mayLeaveAll(windows: readonly EditedWindow[]): Promise<boolean> {
    for (const win of windows) {
      if (!(await this.mayLeave(win))) return false;
    }
    return true;
  }

  /** Close a window that holds files once it may go. */
  async closeWhenSettled(win: EditedWindow): Promise<void> {
    if (!(await this.mayLeave(win)) || win.isDestroyed()) return;
    this.released.add(win.webContents.id);
    win.close();
  }
}
