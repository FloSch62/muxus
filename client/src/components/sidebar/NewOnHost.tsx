import { useState, type SyntheticEvent } from 'react';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import AddIcon from '@mui/icons-material/Add';
import { askNewRexSession } from '../../rex-actions.js';
import type { EnvironmentHost } from '../../state/environments.js';
import { usePrefsStore } from '../../state/prefs.js';
import { plusOutcome } from './row-clicks.js';
import { RowAction } from './session-row-parts.js';

const stop = (event: SyntheticEvent) => event.stopPropagation();

/**
 * A menu is a child of the row in React's tree wherever it is drawn, so what
 * happens in it would reach the row: a click would connect, a key would move
 * the tree's focus. It keeps all of that to itself.
 */
const KEEP_FROM_ROW = {
  onClick: stop,
  onDoubleClick: stop,
  onMouseDown: stop,
  onAuxClick: stop,
  onContextMenu: stop,
  onKeyDown: stop,
  onKeyUp: stop,
} as const;

/**
 * The + of a row that something runs on: one more terminal there, of the
 * kind new terminals are set to be. Only where they are set to be asked for
 * does it ask, and only where a Rex server can take a session: an ordinary
 * one, which ends with its tab, or a Rex session, which runs on. A host
 * without Rex has one kind, and the + opens it.
 */
export function NewOnHost({
  plainLabel,
  onNew,
  onPlain,
  hasRex,
  rexHost,
}: {
  /** What an ordinary tab to the host is called: a session, or a terminal on this computer. */
  plainLabel: string;
  /** One more terminal of the kind new terminals are set to be. */
  onNew: () => void;
  /** An ordinary one, whatever new terminals are set to be: the entry beside "New Rex session". */
  onPlain: () => void;
  /** Rex was found on the host, so a new terminal there can be a Rex session. */
  hasRex: boolean;
  /** The host, when its Rex server can start a session. */
  rexHost?: EnvironmentHost;
}) {
  const kind = usePrefsStore((state) => state.newTerminals);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const outcome = plusOutcome(kind, hasRex, !!rexHost);
  if (outcome !== 'ask' || !rexHost) {
    return (
      <RowAction label={outcome === 'rex' ? 'New Rex session' : plainLabel} onClick={() => onNew()}>
        <AddIcon sx={{ fontSize: 15 }} />
      </RowAction>
    );
  }
  const run = (action: () => unknown) => () => {
    setAt(null);
    void action();
  };
  return (
    <>
      <RowAction
        label={`${plainLabel} or Rex session`}
        onClick={(event) => {
          // The button folds away when the pointer leaves the row: the menu keeps the spot.
          const box = event.currentTarget.getBoundingClientRect();
          setAt({ top: box.bottom, left: box.left });
        }}
      >
        <AddIcon sx={{ fontSize: 15 }} />
      </RowAction>
      <Menu
        open={!!at}
        onClose={() => setAt(null)}
        anchorReference="anchorPosition"
        anchorPosition={at ?? undefined}
        slotProps={{ list: { dense: true } }}
        {...KEEP_FROM_ROW}
      >
        <MenuItem onClick={run(onPlain)}>{plainLabel}</MenuItem>
        <MenuItem onClick={run(() => askNewRexSession(rexHost))}>New Rex session…</MenuItem>
      </Menu>
    </>
  );
}
