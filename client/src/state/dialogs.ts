import type { ReactNode } from 'react';
import { create } from 'zustand';

/**
 * The app's one "ask the user something" queue. Everything that used to reach
 * for `window.confirm`/`window.prompt` posts a request here instead, so every
 * question is themed, keyboard-driven and identical wherever it comes from —
 * and so it works in the desktop app, where Electron replaces `window.prompt`
 * with a function that throws.
 */

export interface ConfirmOption {
  label: string;
  /** Called on confirm when the box was ticked (e.g. "don't ask again"). */
  onChecked: () => void;
}

export interface ConfirmOptions {
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Paints the confirm button as destructive. */
  destructive?: boolean;
  /** Enter cancels: for a question that looks like one where Enter saves. */
  enterCancels?: boolean;
  checkbox?: ConfirmOption;
  /** A short message with the optional checkbox alongside the actions. */
  compact?: boolean;
}

export interface PromptOptions {
  title: string;
  description?: ReactNode;
  label: string;
  initialValue?: string;
  /** How much of the initial value starts selected, all of it by default. */
  initialSelection?: number;
  placeholder?: string;
  confirmLabel?: string;
  /** Lets an empty value be submitted, e.g. to clear an optional name. */
  allowEmpty?: boolean;
  /** Returns a message to block submission, or null when the value is usable. */
  validate?: (value: string) => string | null;
  /** A password field: the value is hidden and returned exactly as typed, untrimmed. */
  masked?: boolean;
}

export type TerminalCloseChoice = 'detach' | 'end' | null;

export type UnsavedFileChoice = 'save' | 'discard' | null;

export type DialogRequest =
  | { id: number; kind: 'unsaved-file'; name: string; resolve: (choice: UnsavedFileChoice) => void }
  | {
      id: number;
      kind: 'terminal-close';
      title: string;
      session: string;
      resolve: (choice: TerminalCloseChoice) => void;
    }
  | ({ id: number; kind: 'confirm'; resolve: (confirmed: boolean) => void } & ConfirmOptions)
  | ({ id: number; kind: 'prompt'; resolve: (value: string | null) => void } & PromptOptions);

interface DialogState {
  /** FIFO — a question raised while another is open waits its turn. */
  queue: DialogRequest[];
  push: (request: DialogRequest) => void;
  resolveHead: (value: boolean | string | null) => void;
}

export const useDialogStore = create<DialogState>()((set, get) => ({
  queue: [],
  push: (request) => set((state) => ({ queue: [...state.queue, request] })),
  resolveHead: (value) => {
    const head = get().queue[0];
    if (!head) return;
    set((state) => ({ queue: state.queue.slice(1) }));
    if (head.kind === 'confirm') head.resolve(value === true);
    else if (head.kind === 'unsaved-file') head.resolve(value === 'save' || value === 'discard' ? value : null);
    else if (head.kind === 'terminal-close') head.resolve(value === 'detach' || value === 'end' ? value : null);
    else head.resolve(typeof value === 'string' ? value : null);
  },
}));

let nextId = 1;

/** Resolves once no question is open. */
export function questionsAnswered(): Promise<void> {
  return new Promise((resolve) => {
    if (useDialogStore.getState().queue.length === 0) return resolve();
    const unsubscribe = useDialogStore.subscribe(({ queue }) => {
      if (queue.length > 0) return;
      unsubscribe();
      resolve();
    });
  });
}

/** Ask for confirmation. Resolves false on cancel, Escape or backdrop click. */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    useDialogStore.getState().push({ id: nextId++, kind: 'confirm', resolve, ...options });
  });
}

/** Ask before something that was typed is thrown away. */
export function confirmDiscard(description: string): Promise<boolean> {
  return confirmAction({ title: 'Discard changes?', description, confirmLabel: 'Discard', destructive: true });
}

/** Only an explicit choice can end a terminal. Dismissal leaves the tab open. */
export function chooseTerminalClose(title: string, session: string): Promise<TerminalCloseChoice> {
  return new Promise((resolve) => {
    useDialogStore.getState().push({ id: nextId++, kind: 'terminal-close', title, session, resolve });
  });
}

/** What to do with an edited file that is about to close. Dismissal keeps it open. */
export function chooseUnsavedFile(name: string): Promise<UnsavedFileChoice> {
  return new Promise((resolve) => {
    useDialogStore.getState().push({ id: nextId++, kind: 'unsaved-file', name, resolve });
  });
}

/** Ask for a line of text. Resolves null when dismissed. */
export function promptForText(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    useDialogStore.getState().push({ id: nextId++, kind: 'prompt', resolve, ...options });
  });
}
