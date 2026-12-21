import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import Box from '@mui/material/Box';
import type { LayoutRect, SplitNode } from '../state/workspace-layout.js';
import { sheet } from '../theme.js';

/** Each of two panes gives half the gap between their sheets. */
export const HALF_GAP = sheet.gap / 2;

export function positionDivider(
  element: HTMLElement,
  direction: SplitNode['direction'],
  bounds: LayoutRect,
  ratio: number,
): void {
  const style = element.style;
  if (direction === 'horizontal') {
    style.left = `${(bounds.x + bounds.width * ratio) * 100}%`;
    style.top = `${bounds.y * 100}%`;
    style.width = `${sheet.gap}px`;
    style.height = `${bounds.height * 100}%`;
    return;
  }
  style.left = `${bounds.x * 100}%`;
  style.top = `${(bounds.y + bounds.height * ratio) * 100}%`;
  style.width = `${bounds.width * 100}%`;
  style.height = `${sheet.gap}px`;
}

const MIN_SPLIT_RATIO = 0.1;
const MAX_SPLIT_RATIO = 0.9;

function clampSplitRatio(ratio: number): number {
  return Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio));
}

interface SplitResizeState {
  pointerId: number;
  pendingRatio: number;
  frame: number;
  bodyCursor: string;
  bodyUserSelect: string;
}

export function SplitDivider({
  direction,
  ratio,
  bounds,
  flush,
  containerRef,
  register,
  onPreview,
  onCommit,
}: {
  direction: SplitNode['direction'];
  ratio: number;
  bounds: LayoutRect;
  /** The panes meet with no gap between them, so the divider is the line that parts them. */
  flush: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  register: (element: HTMLHRElement | null) => void;
  onPreview: (ratio: number) => void;
  onCommit: (ratio: number) => void;
}) {
  const resizeRef = useRef<SplitResizeState | undefined>(undefined);

  useEffect(
    () => () => {
      const resize = resizeRef.current;
      if (!resize) return;
      if (resize.frame) cancelAnimationFrame(resize.frame);
      document.body.style.cursor = resize.bodyCursor;
      document.body.style.userSelect = resize.bodyUserSelect;
      resizeRef.current = undefined;
    },
    [],
  );

  /** Pointer position → this split's own ratio, independent of its depth. */
  const ratioAt = (event: ReactPointerEvent<HTMLHRElement>): number | undefined => {
    const container = containerRef.current;
    if (!container) return undefined;
    const rect = container.getBoundingClientRect();
    const fraction =
      direction === 'horizontal'
        ? (event.clientX - rect.left) / rect.width
        : (event.clientY - rect.top) / rect.height;
    const start = direction === 'horizontal' ? bounds.x : bounds.y;
    const size = direction === 'horizontal' ? bounds.width : bounds.height;
    if (size <= 0) return undefined;
    return clampSplitRatio((fraction - start) / size);
  };

  const update = (event: ReactPointerEvent<HTMLHRElement>) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    const next = ratioAt(event);
    if (next === undefined) return;
    resize.pendingRatio = next;
    if (resize.frame) return;
    resize.frame = requestAnimationFrame(() => {
      resize.frame = 0;
      onPreview(resize.pendingRatio);
    });
  };

  const finish = (event: ReactPointerEvent<HTMLHRElement>, commit: boolean) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    if (resize.frame) cancelAnimationFrame(resize.frame);
    document.body.style.cursor = resize.bodyCursor;
    document.body.style.userSelect = resize.bodyUserSelect;
    resizeRef.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (commit) onCommit(resize.pendingRatio);
    else onPreview(ratio);
  };

  return (
    <Box
      component="hr"
      ref={register}
      aria-label="Resize split"
      aria-orientation={direction === 'horizontal' ? 'vertical' : 'horizontal'}
      aria-valuemin={MIN_SPLIT_RATIO * 100}
      aria-valuemax={MAX_SPLIT_RATIO * 100}
      aria-valuenow={Math.round(ratio * 100)}
      tabIndex={0}
      onDoubleClick={() => onCommit(0.5)}
      onKeyDown={(event) => {
        const decrease =
          direction === 'horizontal' ? event.key === 'ArrowLeft' : event.key === 'ArrowUp';
        const increase =
          direction === 'horizontal' ? event.key === 'ArrowRight' : event.key === 'ArrowDown';
        if (!decrease && !increase && event.key !== 'Home') return;
        event.preventDefault();
        event.stopPropagation();
        onCommit(event.key === 'Home' ? 0.5 : clampSplitRatio(ratio + (increase ? 0.05 : -0.05)));
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        resizeRef.current = {
          pointerId: event.pointerId,
          pendingRatio: ratio,
          frame: 0,
          bodyCursor: document.body.style.cursor,
          bodyUserSelect: document.body.style.userSelect,
        };
        document.body.style.cursor = direction === 'horizontal' ? 'col-resize' : 'row-resize';
        document.body.style.userSelect = 'none';
        // Only moving resizes, so a plain click leaves the split, and tiling, as they are.
      }}
      onPointerMove={update}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
      onLostPointerCapture={(event) => finish(event, false)}
      sx={{
        position: 'absolute',
        border: 0,
        m: 0,
        zIndex: 5,
        touchAction: 'none',
        outline: 'none',
        cursor: direction === 'horizontal' ? 'col-resize' : 'row-resize',
        transform: `translate${direction === 'horizontal' ? 'X' : 'Y'}(-${HALF_GAP}px)`,
        '&::after': {
          content: '""',
          position: 'absolute',
          transition: 'opacity 120ms, background-color 120ms',
          ...(flush
            ? {
                // Panes that touch are parted by a hairline.
                bgcolor: 'sidebarEdge',
                ...(direction === 'horizontal'
                  ? { width: '1px', top: 0, bottom: 0, left: HALF_GAP }
                  : { height: '1px', left: 0, right: 0, top: HALF_GAP }),
              }
            : {
                // The gap between two sheets is the handle; it only shows
                // when reached for.
                borderRadius: '1px',
                bgcolor: 'primary.main',
                opacity: 0,
                ...(direction === 'horizontal'
                  ? { width: 2, top: sheet.radius, bottom: sheet.radius, left: HALF_GAP - 1 }
                  : { height: 2, left: sheet.radius, right: sheet.radius, top: HALF_GAP - 1 }),
              }),
        },
        '&:hover::after, &:active::after, &:focus-visible::after': {
          opacity: 1,
          bgcolor: 'primary.main',
        },
      }}
    />
  );
}
