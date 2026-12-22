import { useRef, type FocusEvent } from 'react';

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Whether a field loses the focus with the whole window, which gives it back when it returns. */
export function leavesWithWindow(event: FocusEvent<Field>): boolean {
  return document.activeElement === event.target;
}

/**
 * Handlers for a field whose text is selected when one enters it, ready to be
 * typed over. When only the window was left, the caret stays where it was.
 */
export function useSelectOnFocus() {
  const windowLeft = useRef(false);
  return {
    onFocus: (event: FocusEvent<Field>) => {
      if (windowLeft.current) return;
      const field = event.target;
      // Selected during the click, the text would count as selected by hand, and on
      // Linux a middle click would paste it instead of what was selected before.
      requestAnimationFrame(() => {
        if (document.activeElement === field) field.select();
      });
    },
    onBlur: (event: FocusEvent<Field>) => {
      windowLeft.current = leavesWithWindow(event);
    },
  };
}
