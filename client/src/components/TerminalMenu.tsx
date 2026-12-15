import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import Fade from '@mui/material/Fade';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu, { type MenuProps } from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import MenuList from '@mui/material/MenuList';
import Paper from '@mui/material/Paper';
import Popper from '@mui/material/Popper';
import { styled } from '@mui/material/styles';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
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

/** Keep both menus in viewport coordinates, including while the parent fades in. */
export function TerminalMenu(props: MenuProps) {
  // The web app scales the document with CSS zoom. MUI and Popper measure
  // screen pixels, so scale the menu contents only, keeping both anchors unscaled.
  const zoom = Number(document.documentElement.style.zoom) || 1;
  return (
    <Menu
      slots={{ transition: Fade }}
      transitionDuration={120}
      sx={zoom === 1 ? undefined : {
        zoom: 1 / zoom,
        '& .MuiMenu-list > :not([role="presentation"]), & .MuiMenu-list > [role="presentation"] > .MuiPaper-root': { zoom },
      }}
      {...props}
    />
  );
}

const MenuPaper = styled(Paper, { name: 'MuiMenu', slot: 'Paper' })({
  minWidth: 216,
  maxHeight: 'calc(100vh - 16px)',
  overflow: 'auto',
});

// Keep the flyout inside the parent menu's focus trap. Fixed positioning lets
// it extend past the scrolling paper and flip to the left at the window edge.
const flyoutOptions = {
  strategy: 'fixed' as const,
  modifiers: [
    { name: 'flip', options: { altBoundary: false, padding: 8 } },
    { name: 'preventOverflow', options: { altBoundary: false, altAxis: true, padding: 8 } },
    { name: 'offset', options: { offset: [-7, 3] } },
  ],
};

/** Targets the terminal whose menu was opened, including a tab in another pane. */
export function SpecialKeyMenuItem({ tab, onClose }: { tab?: TerminalTab; onClose: () => void }) {
  const menuId = useId();
  const trigger = useRef<HTMLLIElement>(null);
  const [open, setOpen] = useState<'hover' | 'focus' | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const bindings = usePrefsStore((state) => state.keybindings);
  const cancelTimer = () => window.clearTimeout(timer.current);
  useEffect(() => cancelTimer, []);

  if (!supportsSpecialKeys(tab)) return null;
  const enabled = canSendSpecialKey(tab);
  const show = () => {
    cancelTimer();
    setOpen('focus');
  };
  const dismiss = () => {
    cancelTimer();
    setOpen(null);
    trigger.current?.focus();
  };
  const leave = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    cancelTimer();
    // Give the pointer time to cross the gap, including on a diagonal.
    if (open) timer.current = window.setTimeout(dismiss, 240);
  };
  const send = (key: SpecialKey | 'break') => {
    cancelTimer();
    if (key === 'break') sendBreak(tab);
    else sendSpecialKey(tab, key);
    setOpen(null);
    onClose();
    requestAnimationFrame(() => {
      if (useTabsStore.getState().activeId === tab.id) terminalHandle(tab.id)?.focus();
    });
  };

  return (
    <>
      <MenuItem
        ref={trigger}
        disabled={!enabled}
        aria-haspopup="menu"
        aria-expanded={!!open}
        aria-controls={open ? menuId : undefined}
        onClick={show}
        onPointerEnter={(event) => {
          if (event.pointerType !== 'mouse') return;
          cancelTimer();
          if (!open) {
            timer.current = window.setTimeout(() => {
              trigger.current?.focus({ preventScroll: true });
              setOpen('hover');
            }, 160);
          }
        }}
        onPointerLeave={leave}
        onKeyDown={(event) => {
          cancelTimer();
          if (event.key === 'ArrowRight') {
            event.preventDefault();
            show();
          } else if (open && event.key === 'Escape') {
            event.stopPropagation();
            dismiss();
          } else if (open && event.key !== 'Enter' && event.key !== ' ') {
            dismiss();
          }
        }}
        sx={{ bgcolor: open ? 'action.selected' : undefined }}
      >
        <ListItemIcon><KeyboardOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText>Send special key</ListItemText>
        <ChevronRightIcon sx={{ ml: 2, mr: -0.5, fontSize: 18, color: 'text.secondary' }} />
      </MenuItem>
      <Popper
        open={!!open && enabled}
        anchorEl={trigger.current}
        disablePortal
        placement="right-start"
        popperOptions={flyoutOptions}
        slots={{ root: 'li' }}
        slotProps={{ root: { role: 'presentation' } }}
        sx={{ zIndex: 1 }}
        onPointerEnter={cancelTimer}
        onPointerLeave={leave}
      >
        <MenuPaper>
          <MenuList
            id={menuId}
            aria-label="Send special key"
            autoFocusItem={open === 'focus'}
            onKeyDown={(event) => {
              cancelTimer();
              // Only this list should advance on arrows or type-ahead.
              if (event.key === 'Tab') return;
              event.stopPropagation();
              if (event.key === 'ArrowLeft' || event.key === 'Escape') {
                event.preventDefault();
                dismiss();
              }
            }}
            sx={{ py: 0.75 }}
          >
            {SPECIAL_KEYS.map((key) => (
              <MenuItem
                key={key.id}
                aria-label={`Send ${key.label}`}
                aria-describedby={`${menuId}-${key.id}`}
                onClick={() => send(key)}
                sx={{ gap: 1.5, minHeight: 36 }}
              >
                <Box component="kbd" sx={{ ...keycapSx(11.5), width: 58, lineHeight: '20px' }}>
                  {key.label === 'Escape' ? 'Esc' : key.label}
                </Box>
                <ListItemText id={`${menuId}-${key.id}`}>
                  {specialKeyDescription(key, isLibvirtConsole(tab))}
                </ListItemText>
                <ChordHint chord={chordLabels(key.id, bindings)[0]} />
              </MenuItem>
            ))}
            {supportsBreak(tab) ? <Divider /> : null}
            {supportsBreak(tab) ? (
              <MenuItem onClick={() => send('break')} sx={{ gap: 1.5 }}>
                <ListItemIcon sx={{ width: 58, justifyContent: 'center' }}>
                  <PowerInputOutlinedIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>Send BREAK</ListItemText>
                <ChordHint chord={chordLabels('terminal.send-break', bindings)[0]} />
              </MenuItem>
            ) : null}
          </MenuList>
        </MenuPaper>
      </Popper>
    </>
  );
}
