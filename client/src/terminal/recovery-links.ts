import type { IDisposable, ILink, Terminal } from '@xterm/xterm';
import { recoveryWords } from '../connection-recovery.js';
import { terminalLinkActivationMatches } from './file-link-activation.js';
import { bufferPosition, logicalLineAt } from './file-links.js';

/** What an ended session offers in the last line it wrote. */
export interface RecoveryActions {
  reconnect: () => void;
  diagnose: () => void;
}

/**
 * Make the words of an ended session's last line do what its keys do, with a
 * plain click. That line is always the one above the cursor, so the older
 * ones further up stay text.
 */
export function attachRecoveryLinks(
  term: Terminal,
  ended: () => boolean,
  actions: RecoveryActions,
): IDisposable {
  return term.registerLinkProvider({
    provideLinks: (bufferLineNumber, callback) => {
      const buffer = term.buffer.active;
      const prompt = ended() ? logicalLineAt(term, buffer.baseY + buffer.cursorY) : undefined;
      if (!prompt || prompt.startLine !== logicalLineAt(term, bufferLineNumber)?.startLine) {
        callback(undefined);
        return;
      }
      const links = recoveryWords(prompt.text).flatMap(({ action, hint, start, end }): ILink[] => {
        const first = bufferPosition(term, prompt.startLine, start);
        const last = bufferPosition(term, prompt.startLine, end - 1);
        if (!first || !last) return [];
        return [
          {
            range: {
              start: { x: first[1] + 1, y: first[0] + 1 },
              end: { x: last[1] + 1, y: last[0] + 1 },
            },
            text: prompt.text.slice(start, end),
            decorations: { pointerCursor: true, underline: true },
            hover: () => term.element?.setAttribute('title', hint),
            leave: () => term.element?.removeAttribute('title'),
            activate: (event) => {
              // A drag that ends on the words has selected text.
              if (!ended() || term.hasSelection() || !terminalLinkActivationMatches(event, 'direct')) return;
              actions[action]();
            },
          },
        ];
      });
      callback(links.length > 0 ? links : undefined);
    },
  });
}
