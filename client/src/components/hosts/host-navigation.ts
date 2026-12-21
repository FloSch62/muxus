import type { HostsTabView } from '../../state/prefs.js';

/** Every key from `from` to `to` in the order on screen, both included. */
export function rangeOf(keys: readonly string[], from: string, to: string): Set<string> {
  const start = keys.indexOf(from);
  const end = keys.indexOf(to);
  if (end < 0) return new Set();
  const [low, high] = start < 0 ? [end, end] : start <= end ? [start, end] : [end, start];
  return new Set(keys.slice(low, high + 1));
}

/**
 * The host an arrow key moves to. A table is a column; cards wrap, so up and
 * down go to the card nearest above or below on screen.
 */
export function neighbourKey(
  pressed: string,
  current: string,
  keys: readonly string[],
  elements: ReadonlyMap<string, HTMLElement>,
  mode: HostsTabView,
): string | undefined {
  const index = keys.indexOf(current);
  if (index < 0) return undefined;
  if (pressed === 'Home') return keys[0];
  if (pressed === 'End') return keys[keys.length - 1];
  const vertical = pressed === 'ArrowUp' || pressed === 'ArrowDown';
  const horizontal = pressed === 'ArrowLeft' || pressed === 'ArrowRight';
  if (!vertical && !horizontal) return undefined;
  if (mode === 'table') {
    if (horizontal) return undefined;
    return keys[index + (pressed === 'ArrowUp' ? -1 : 1)] ?? current;
  }
  if (horizontal) return keys[index + (pressed === 'ArrowLeft' ? -1 : 1)] ?? current;
  const from = elements.get(current)?.getBoundingClientRect();
  if (!from) return undefined;
  const direction = pressed === 'ArrowUp' ? -1 : 1;
  const center = from.left + from.width / 2;
  let best: { key: string; row: number; offset: number } | undefined;
  for (let i = index + direction; i >= 0 && i < keys.length; i += direction) {
    const rect = elements.get(keys[i]!)?.getBoundingClientRect();
    if (!rect || Math.abs(rect.top - from.top) < 2) continue;
    // The first row reached is the one to land in; stop once past it.
    if (best && Math.abs(rect.top - best.row) >= 2) break;
    const offset = Math.abs(rect.left + rect.width / 2 - center);
    if (!best || offset < best.offset) best = { key: keys[i]!, row: rect.top, offset };
  }
  return best?.key ?? current;
}
