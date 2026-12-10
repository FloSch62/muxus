import { exportFilename, saveTextFile } from '../save-file.js';
import { useTabsStore } from '../state/tabs.js';
import { tabTitle } from '../tab-titles.js';
import { terminalHandle } from './terminal-registry.js';

export type TerminalOutputFormat = 'text' | 'html';

/**
 * Save what a terminal holds right now, scrollback and screen, as plain text
 * or as HTML that keeps the colours. It reads the terminal itself, so the
 * session needs no logging and may have ended. False for a tab without a
 * terminal.
 */
export function saveTerminalOutput(
  tabId: string | null | undefined,
  format: TerminalOutputFormat = 'text',
): boolean {
  const tab = useTabsStore.getState().tabs.find((candidate) => candidate.id === tabId);
  const terminal = terminalHandle(tabId);
  if (!tab || !terminal) return false;
  if (format === 'html') {
    saveTextFile(exportFilename(tabTitle(tab), 'html'), terminal.bufferHtml(), 'text/html');
  } else {
    saveTextFile(exportFilename(tabTitle(tab), 'txt'), terminal.bufferText());
  }
  return true;
}
