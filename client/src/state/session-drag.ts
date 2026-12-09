import { create } from 'zustand';

/** A Rex session being dragged to another place among the sessions of its host. */
export interface SessionDragSource {
  /** The key of the host's Rex record. */
  host: string;
  session: string;
}

export interface SessionDropTarget {
  session: string;
  edge: 'before' | 'after';
}

interface SessionDragState {
  source: SessionDragSource | null;
  /** Where it would land, while it is over a session of the same host. */
  target: SessionDropTarget | null;
  start: (source: SessionDragSource) => void;
  aim: (target: SessionDropTarget | null) => void;
  end: () => void;
}

/**
 * The drag of a session row. The rows read it one by one, so only the two
 * that a move of the pointer concerns draw again: the one that loses the
 * line and the one that gets it.
 */
export const useSessionDragStore = create<SessionDragState>()((set) => ({
  source: null,
  target: null,
  start: (source) => set({ source, target: null }),
  aim: (target) =>
    set((state) =>
      state.target?.session === target?.session && state.target?.edge === target?.edge ? state : { target },
    ),
  end: () => set((state) => (state.source || state.target ? { source: null, target: null } : state)),
}));
