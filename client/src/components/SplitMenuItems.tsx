import Divider from '@mui/material/Divider';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import HorizontalSplitOutlinedIcon from '@mui/icons-material/HorizontalSplitOutlined';
import VerticalSplitOutlinedIcon from '@mui/icons-material/VerticalSplitOutlined';
import { useChordLabel } from '../keymap/hints.js';
import { splitCopiesSession, splitTabPane } from '../session-actions.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore, type TerminalTab } from '../state/tabs.js';
import { ChordHint } from './ChordHint.js';

/**
 * What a split is called where it is offered: "Split" while the session is
 * opened again as it is, "Add pane" while the new pane asks what to show.
 */
export function splitLabel(copies: boolean, direction: 'right' | 'down'): string {
  if (direction === 'right') return copies ? 'Split right' : 'Add pane to the right';
  return copies ? 'Split down' : 'Add pane below';
}

/** Splitting a terminal from its own menu: the two rows and the line that ends them. */
export function SplitMenuItems({ tab, onClose }: { tab: TerminalTab; onClose: () => void }) {
  const groups = useTabsStore((s) => !!s.groups);
  const focused = useTabsStore((s) => s.activeId === tab.id);
  const inherits = usePrefsStore((s) => s.splitInheritsSession);
  const rightChord = useChordLabel('pane.split.right');
  const downChord = useChordLabel('pane.split.down');
  // A pane with a strip of its own is split whatever comes to fill it.
  const copies = !groups || splitCopiesSession(tab, inherits);
  const rows = [
    { direction: 'right', Icon: VerticalSplitOutlinedIcon, chord: rightChord },
    { direction: 'down', Icon: HorizontalSplitOutlinedIcon, chord: downChord },
  ] as const;
  return (
    <>
      {rows.map(({ direction, Icon, chord }) => (
        <MenuItem
          key={direction}
          onClick={() => {
            onClose();
            splitTabPane(tab.id, direction);
          }}
        >
          <ListItemIcon>
            <Icon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{splitLabel(copies, direction)}</ListItemText>
          {/* The keys split the pane in focus. */}
          <ChordHint chord={focused ? chord : undefined} />
        </MenuItem>
      ))}
      <Divider />
    </>
  );
}
