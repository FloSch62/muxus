import type { IDisposable, Terminal } from '@xterm/xterm';
import { stripInvisibleCharacters } from './program-status.js';

/*
 * OSC 0 and OSC 2 set the title of the terminal. Console servers of network
 * labs send the name of the node with it, once, as a client connects; shells
 * set it at every prompt. All of it is untrusted output of the far end.
 */

/** Longest title kept, in characters. A tab shows far less, its tooltip the rest. */
export const MAX_PROGRAM_TITLE_LENGTH = 256;
/**
 * Titles are taken up at most this often, the last one, so that the title of
 * a command that is over at once never shows.
 */
export const PROGRAM_TITLE_INTERVAL_MS = 200;

/** `user@host: ~/src`, as a shell's prompt sets it. */
const PROMPT_TITLE = /^[^\s@:/]+@([A-Za-z0-9](?:[\w.-]*[A-Za-z0-9])?)(?:\s*:|$)/;

/** What UNetLab's consoles send for a node that was given no name. */
const NAMELESS = 'Terminal Server';

/** A title in one line, without the characters that could disguise it. */
export function plainProgramTitle(title: string): string {
  // It can be megabytes long, and only its start can show.
  const start = title.slice(0, MAX_PROGRAM_TITLE_LENGTH * 4).replace(/\p{Cc}+/gu, ' ');
  return Array.from(stripInvisibleCharacters(start).trim()).slice(0, MAX_PROGRAM_TITLE_LENGTH).join('').trimEnd();
}

/**
 * The name a title gives the far end: the host of a shell's prompt, without
 * the directory that changes all the time, or over Telnet the title itself,
 * which a console server sets to what the console belongs to. Over SSH any
 * other title is a program's. Empty when the name is taken back, undefined
 * when the title says nothing about the name.
 */
export function nameFromTitle(kind: 'ssh' | 'telnet', title: string): string | undefined {
  const plain = plainProgramTitle(title);
  const prompt = PROMPT_TITLE.exec(plain)?.[1];
  if (prompt) return prompt;
  return kind === 'ssh' || plain === NAMELESS ? undefined : plain;
}

export interface ProgramTitleTracker extends IDisposable {
  /** Forget a title that was not reported yet: the session that set it is gone. */
  reset: () => void;
}

/** Report the titles set in a terminal, the last one at most every PROGRAM_TITLE_INTERVAL_MS. */
export function attachProgramTitle(
  term: Pick<Terminal, 'onTitleChange'>,
  onTitle: (title: string) => void,
): ProgramTitleTracker {
  let latest = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reset = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const subscription = term.onTitleChange((title) => {
    latest = title;
    timer ??= setTimeout(() => {
      timer = undefined;
      onTitle(latest);
    }, PROGRAM_TITLE_INTERVAL_MS);
  });
  return {
    reset,
    dispose: () => {
      reset();
      subscription.dispose();
    },
  };
}
