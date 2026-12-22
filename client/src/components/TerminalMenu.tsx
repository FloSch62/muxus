import { useId } from 'react';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import PowerInputOutlinedIcon from '@mui/icons-material/PowerInputOutlined';
import { chordLabels } from '../keymap/hints.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore, type TerminalTab } from '../state/tabs.js';
import { sendBreak, supportsBreak } from '../terminal/send-break.js';
import {
  canSendSpecialKey,
  isLibvirtConsole,
  sendSpecialKey,
  SPECIAL_KEYS,
  specialKeyDescription,
  supportsSpecialKeys,
  type SpecialKey,
} from '../terminal/special-keys.js';
import { terminalHandle } from '../terminal/terminal-registry.js';
import { ChordHint } from './ChordHint.js';
import { keycapSx } from './chord-style.js';
import { Submenu } from './NestedMenu.js';

/** Targets the terminal whose menu was opened, including a tab in another pane. */
export function SpecialKeyMenuItem({ tab, onClose }: { tab?: TerminalTab; onClose: () => void }) {
  const menuId = useId();
  const bindings = usePrefsStore((state) => state.keybindings);
  const focused = useTabsStore((state) => state.activeId === tab?.id);
  if (!supportsSpecialKeys(tab)) return null;
  const send = (key: SpecialKey | 'break') => {
    if (key === 'break') sendBreak(tab);
    else sendSpecialKey(tab, key);
    onClose();
    requestAnimationFrame(() => {
      if (useTabsStore.getState().activeId === tab.id) terminalHandle(tab.id)?.focus();
    });
  };

  return (
    <Submenu
      label="Send special key"
      icon={<KeyboardOutlinedIcon fontSize="small" />}
      disabled={!canSendSpecialKey(tab)}
    >
      {SPECIAL_KEYS.map((key) => (
        <MenuItem
          key={key.id}
          aria-label={`Send ${key.label}`}
          aria-describedby={`${menuId}-${key.id}`}
          onClick={() => send(key)}
          sx={{ gap: 1.5 }}
        >
          <Box component="kbd" sx={{ ...keycapSx(11.5), width: 58, lineHeight: '20px' }}>
            {key.label === 'Escape' ? 'Esc' : key.label}
          </Box>
          <ListItemText id={`${menuId}-${key.id}`}>
            {specialKeyDescription(key, isLibvirtConsole(tab))}
          </ListItemText>
          {focused && <ChordHint chord={chordLabels(key.id, bindings)[0]} />}
        </MenuItem>
      ))}
      {supportsBreak(tab) ? <Divider /> : null}
      {supportsBreak(tab) ? (
        <MenuItem onClick={() => send('break')} sx={{ gap: 1.5 }}>
          <ListItemIcon sx={{ width: 58, justifyContent: 'center' }}>
            <PowerInputOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Send BREAK</ListItemText>
          {focused && <ChordHint chord={chordLabels('terminal.send-break', bindings)[0]} />}
        </MenuItem>
      ) : null}
    </Submenu>
  );
}
