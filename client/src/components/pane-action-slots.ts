import { create } from 'zustand';

interface PaneActionSlots {
  /** By tab: the place in its pane's heading for the actions of what the pane shows. */
  slots: Readonly<Record<string, HTMLElement>>;
}

/**
 * A pane's heading and its content are drawn in different parts of the canvas,
 * so the heading says here where a panel's own actions go.
 */
export const usePaneActionSlots = create<PaneActionSlots>(() => ({ slots: {} }));

export function offerPaneActionSlot(tabId: string, element: HTMLElement): void {
  usePaneActionSlots.setState(({ slots }) =>
    slots[tabId] === element ? {} : { slots: { ...slots, [tabId]: element } },
  );
}

/** Takes back the slot a heading offered, unless another heading has offered its own since. */
export function withdrawPaneActionSlot(tabId: string, element: HTMLElement): void {
  usePaneActionSlots.setState(({ slots }) => {
    if (slots[tabId] !== element) return {};
    const rest = { ...slots };
    delete rest[tabId];
    return { slots: rest };
  });
}
