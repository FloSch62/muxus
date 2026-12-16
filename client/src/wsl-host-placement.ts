import { useMemo } from 'react';
import { usePrefsStore, type WslHostPlacement } from './state/prefs.js';

/** What to change of where a distribution is filed: `group` null lifts it out of every folder. */
export interface WslHostPlacementChange {
  group?: string | null;
  sortOrder?: number;
}

/**
 * File WSL distributions among the hosts. A saved host keeps its folder and
 * its place in its own record; a distribution is installed, not saved, so
 * these are kept with the preferences of this computer, by its host key.
 */
export function placeWslHosts(changes: ReadonlyMap<string, WslHostPlacementChange>): void {
  if (changes.size === 0) return;
  const { wslHostPlacement, set } = usePrefsStore.getState();
  const next: Record<string, WslHostPlacement> = { ...wslHostPlacement };
  for (const [key, change] of changes) {
    const placed: WslHostPlacement = { ...next[key] };
    if (change.group === null) delete placed.group;
    else if (change.group !== undefined) placed.group = change.group;
    if (change.sortOrder !== undefined) placed.sortOrder = change.sortOrder;
    if (Object.keys(placed).length > 0) next[key] = placed;
    else delete next[key];
  }
  set({ wslHostPlacement: next });
}

/**
 * The places of the distributions in one order of sibling hosts. The saved
 * hosts among them are numbered by the server, 0 upwards in the order sent; a
 * distribution takes a number between those of its saved neighbours, so the
 * two sort into the order given without the server knowing of it.
 */
export function wslSortOrders(order: readonly { key: string; wsl: boolean }[]): Map<string, number> {
  const orders = new Map<string, number>();
  let saved = 0;
  let run: string[] = [];
  const settle = () => {
    run.forEach((key, index) => orders.set(key, saved - 1 + (index + 1) / (run.length + 1)));
    run = [];
  };
  for (const { key, wsl } of order) {
    if (wsl) {
      run.push(key);
      continue;
    }
    settle();
    saved += 1;
  }
  settle();
  return orders;
}

/**
 * The folders only the preferences know of, for pickers: those created and
 * still empty, and those a distribution is filed in, which no saved host names.
 */
export function usePreferenceFolders(): string[] {
  const emptyFolders = usePrefsStore((state) => state.sidebarEmptyFolders);
  const placement = usePrefsStore((state) => state.wslHostPlacement);
  return useMemo(() => {
    const filed = Object.values(placement).flatMap((placed) => placed.group ?? []);
    return filed.length > 0 ? [...emptyFolders, ...filed] : emptyFolders;
  }, [emptyFolders, placement]);
}
