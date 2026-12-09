import { useCallback, useEffect, useMemo, useState } from 'react';
import { isSessionRowKey } from '../../sidebar-sessions.js';
import { useRexHostsStore } from '../../state/rex-hosts.js';

const NONE: ReadonlySet<string> = new Set();

function put(current: ReadonlySet<string>, key: string, present: boolean): ReadonlySet<string> {
  if (current.has(key) === present) return current;
  const next = new Set(current);
  if (present) next.add(key);
  else next.delete(key);
  return next;
}

export interface SessionFolds {
  isExpanded: (key: string) => boolean;
  setExpanded: (key: string, expanded: boolean) => void;
}

/**
 * How what a host lists beneath itself folds, the same wherever the host is
 * listed. A host shows what runs on it until it is folded, which is kept for
 * every window and every run; a session with several terminals shows them
 * once it is unfolded. A search unfolds everything it finds, and what is
 * folded meanwhile is forgotten with the search.
 *
 * `scope` is what the list is narrowed by: the folds made under one narrowing
 * do not carry over to the next.
 */
export function useSessionFolds(filtering: boolean, scope: unknown): SessionFolds {
  const foldedHosts = useRexHostsStore((state) => state.collapsed);
  const foldedHostKeys = useMemo(() => new Set(foldedHosts), [foldedHosts]);
  const [expandedSessions, setExpandedSessions] = useState(NONE);
  const [foldedInSearch, setFoldedInSearch] = useState(NONE);
  useEffect(() => {
    setFoldedInSearch(NONE);
  }, [scope]);

  const isExpanded = useCallback(
    (key: string) => {
      if (filtering) return !foldedInSearch.has(key);
      return isSessionRowKey(key) ? expandedSessions.has(key) : !foldedHostKeys.has(key);
    },
    [filtering, foldedInSearch, expandedSessions, foldedHostKeys],
  );
  const setExpanded = useCallback(
    (key: string, expanded: boolean) => {
      if (filtering) setFoldedInSearch((current) => put(current, key, !expanded));
      else if (isSessionRowKey(key)) setExpandedSessions((current) => put(current, key, expanded));
      else useRexHostsStore.getState().setCollapsed(key, !expanded);
    },
    [filtering],
  );
  return useMemo(() => ({ isExpanded, setExpanded }), [isExpanded, setExpanded]);
}
