import { useTabsStore } from '../../state/tabs.js';

type TabUpdate = Parameters<ReturnType<typeof useTabsStore.getState>['update']>[1];

/**
 * The updates of one terminal's session. What the server announces while a
 * session starts arrives as one message after the other. Nothing waits for
 * it, so it is held for the update that follows, or a moment without one.
 */
export function tabUpdates(tabId: string) {
  let announced: TabUpdate | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const apply = (patch: TabUpdate) => {
    clearTimeout(timer);
    timer = undefined;
    const held = announced;
    announced = undefined;
    useTabsStore.getState().update(tabId, { ...held, ...patch });
  };
  return {
    apply,
    announce: (patch: TabUpdate) => {
      announced = { ...announced, ...patch };
      timer ??= setTimeout(() => apply({}), 0);
    },
    dispose: () => apply({}),
  };
}
