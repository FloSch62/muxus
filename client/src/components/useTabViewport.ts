import { useCallback, useLayoutEffect, useRef, useState } from 'react';

export const TAB_SCROLL_EDGE = 36;
const TAB_SCROLL_TOLERANCE = 8;

type TabScrollState = {
  overflow: boolean;
  canScrollLeft: boolean;
  canScrollRight: boolean;
};

const INITIAL_TAB_SCROLL_STATE: TabScrollState = {
  overflow: false,
  canScrollLeft: false,
  canScrollRight: false,
};

/** Keep the active tab visible and animate reorders without changing the layout slots. */
export function useTabViewport(activeId: string | null, orderKey: string) {
  const tabElements = useRef(new Map<string, HTMLElement>());
  const flipLefts = useRef(new Map<string, number>());
  /** Hovered midpoints are unreliable while tabs are sliding; pause live resorting until then. */
  const settleUntil = useRef(0);
  const tabViewportRef = useRef<HTMLDivElement>(null);
  const tabActionsRef = useRef<HTMLDivElement>(null);
  const groupHeaderRef = useRef<HTMLDivElement>(null);
  const previousOrderKey = useRef(orderKey);
  const [scrollState, setScrollState] = useState<TabScrollState>(INITIAL_TAB_SCROLL_STATE);

  const updateScrollState = useCallback(() => {
    const viewport = tabViewportRef.current;
    if (!viewport) return;
    const maxScrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const next = {
      overflow: maxScrollLeft > TAB_SCROLL_TOLERANCE,
      canScrollLeft: viewport.scrollLeft > TAB_SCROLL_TOLERANCE,
      canScrollRight: viewport.scrollLeft < maxScrollLeft - TAB_SCROLL_TOLERANCE,
    };
    setScrollState((current) =>
      current.overflow === next.overflow &&
      current.canScrollLeft === next.canScrollLeft &&
      current.canScrollRight === next.canScrollRight
        ? current
        : next,
    );
  }, []);

  const revealTab = useCallback((tabId: string, behavior: ScrollBehavior = 'smooth') => {
    const viewport = tabViewportRef.current;
    const tab = tabElements.current.get(tabId);
    const element = tab ?? groupHeaderRef.current;
    if (!viewport || !element) return;

    const reservedRight = tabActionsRef.current?.offsetWidth ?? 0;
    const available = viewport.clientWidth - reservedRight;
    const edge = Math.min(TAB_SCROLL_EDGE, Math.max(0, (available - element.offsetWidth) / 2));
    // Keyboard focus can reach a tab in another group before that group is activated.
    const header = tab?.parentElement?.querySelector<HTMLElement>(':scope > [data-muxus-group-header]');
    const inset = header && getComputedStyle(header).position === 'sticky'
      ? header.offsetWidth + 4 : 0;
    const visibleLeft = viewport.scrollLeft + edge + inset;
    const visibleRight = viewport.scrollLeft + available - edge;
    const tabLeft = element.offsetLeft;
    const tabRight = tabLeft + element.offsetWidth;
    if (tabLeft < visibleLeft) {
      viewport.scrollTo({ left: Math.max(0, tabLeft - edge - inset), behavior });
    } else if (tabRight > visibleRight) {
      viewport.scrollTo({
        left: tabRight - available + edge,
        behavior,
      });
    }
  }, []);

  const scrollTabs = (direction: -1 | 1) => {
    const viewport = tabViewportRef.current;
    if (!viewport) return;
    viewport.scrollBy({
      left: direction * Math.max(160, viewport.clientWidth * 0.72),
      behavior: 'smooth',
    });
  };

  useLayoutEffect(() => {
    const viewport = tabViewportRef.current;
    const actions = tabActionsRef.current;
    if (!viewport || !actions) return;

    updateScrollState();
    // The pinned actions can cover the selected tab when the window narrows.
    const observer = new ResizeObserver(() => {
      const room = viewport.clientWidth - actions.offsetWidth - 2 * TAB_SCROLL_EDGE;
      viewport.style.setProperty('--tab-room', Math.max(0, room) + 'px');
      updateScrollState();
      if (activeId) revealTab(activeId);
    });
    observer.observe(viewport);
    observer.observe(actions);

    const handleWheel = (event: WheelEvent) => {
      const maxScrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
      if (maxScrollLeft <= TAB_SCROLL_TOLERANCE) return;

      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY;
      if (!delta) return;

      event.preventDefault();
      viewport.scrollLeft += delta;
    };

    viewport.addEventListener('scroll', updateScrollState, { passive: true });
    viewport.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', updateScrollState);
      viewport.removeEventListener('wheel', handleWheel);
    };
  }, [activeId, orderKey, revealTab, updateScrollState]);

  // FLIP: when this pane's tab order changes (live drag resorting, reorder
  // chords, drops), slide each tab from its previous slot instead of teleporting.
  useLayoutEffect(() => {
    const moved = previousOrderKey.current !== orderKey;
    previousOrderKey.current = orderKey;
    const lefts = flipLefts.current;
    for (const id of lefts.keys()) {
      if (!tabElements.current.has(id)) lefts.delete(id);
    }
    for (const [id, element] of tabElements.current) {
      // offsetLeft is the layout slot: unaffected by strip scroll and by a
      // still-running slide, so back-to-back reorders start from the truth.
      const left = element.offsetLeft;
      const from = lefts.get(id);
      if (moved && from !== undefined && from !== left && typeof element.animate === 'function') {
        element.animate(
          [{ transform: `translateX(${from - left}px)` }, { transform: 'none' }],
          { duration: 160, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
        );
        settleUntil.current = performance.now() + 170;
      }
      lefts.set(id, left);
    }
  });

  return {
    tabElements, settleUntil, tabViewportRef, tabActionsRef, groupHeaderRef,
    scrollState, scrollTabs, revealTab,
  };
}
