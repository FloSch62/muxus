import type { DragEvent } from 'react';
import { detachTabToNewWindow } from '../session-actions.js';
import type { TerminalTab } from '../state/tabs.js';
import { activeTabTransfer, beginTabDrag, endTabDrag, writeTabTransfer } from '../tab-drag.js';
import { focusActiveTab } from '../tab-focus.js';
import { tabTitle } from '../tab-titles.js';

/** A tab and its pane heading are handles for the same live view. A group label represents its front tab. */
export function tabDragHandlers(
  tab: TerminalTab,
  { group }: { group?: boolean } = {},
) {
  return {
    draggable: true,
    onDragStart(event: DragEvent<HTMLElement>) {
      const transferId = beginTabDrag(tab.id, group);
      event.dataTransfer.effectAllowed = 'move';
      writeTabTransfer(event.dataTransfer, transferId);
      if (!tab.newPane) {
        void import('../tab-transfer.js').then((module) => module.registerTabTransferSource(transferId, tab.id));
      }
    },
    onDragEnd(event: DragEvent<HTMLElement>) {
      // The press that began the drag took the keyboard along.
      focusActiveTab();
      const current = activeTabTransfer();
      if (current?.tabId !== tab.id) return;
      if (!tab.newPane) detachTabToNewWindow(current.transferId, tabTitle(tab), event);
      endTabDrag(current.transferId);
    },
  };
}
