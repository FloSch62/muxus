import Divider from '@mui/material/Divider';
import ListItemIcon from '@mui/material/ListItemIcon';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import BookmarkAddOutlinedIcon from '@mui/icons-material/BookmarkAddOutlined';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import TabUnselectedOutlinedIcon from '@mui/icons-material/TabUnselectedOutlined';
import TerminalIcon from '@mui/icons-material/Terminal';
import { loadSettingsDialog } from '../../lazy-features.js';
import { saveWslShellProfile } from '../../local-shell-launchers.js';
import { openLocalShellProfile, openLocalTerminal, requestCloseTabs } from '../../session-actions.js';
import type { HostSessions } from '../../sidebar-sessions.js';
import type { LocalShellProfileConfig } from '../../state/prefs.js';
import { useUiStore } from '../../state/ui.js';
import { rexHostMenuItems } from './SessionRowMenu.js';

export interface LocalShellMenuState {
  position: { top: number; left: number };
  /** Null for the Local terminal row, which opens the default shell. */
  profile: LocalShellProfileConfig | null;
  /** An installed WSL distribution listed automatically, not a saved profile. */
  wsl: boolean;
}

/** Right-click on Local terminal, a saved shell profile or a WSL distribution. */
export function LocalShellContextMenu({
  menu,
  onClose,
  sessions,
  rexHidden = false,
  onShowRex,
}: {
  menu: LocalShellMenuState | null;
  onClose: () => void;
  /** What runs on this computer, for the Local terminal row. */
  sessions?: HostSessions;
  /** This computer's Rex sessions were taken out of the sidebar. */
  rexHidden?: boolean;
  onShowRex?: () => void;
}) {
  const openSettings = useUiStore((s) => s.openSettings);

  const run = (action: (menu: LocalShellMenuState) => void) => () => {
    if (menu) action(menu);
    onClose();
  };

  return (
    <Menu
      open={!!menu}
      anchorReference="anchorPosition"
      anchorPosition={menu?.position}
      onClose={onClose}
    >
      <MenuItem
        onClick={run(({ profile }) =>
          // Named beside "New Rex session", this one is the ordinary terminal.
          profile ? openLocalShellProfile(profile) : openLocalTerminal(undefined, { plain: true }),
        )}
      >
        <ListItemIcon>
          <TerminalIcon fontSize="small" />
        </ListItemIcon>
        {/* Beside "New Rex session" the row's own entry says which kind it opens. */}
        {menu && !menu.profile ? 'New terminal' : 'Open'}
      </MenuItem>
      {menu && !menu.profile && sessions?.rex
        ? rexHostMenuItems({
            rex: sessions.rex,
            run: (action) => run(() => void action()),
            icons: true,
          })
        : null}
      {menu && !menu.profile && rexHidden && onShowRex ? (
        <MenuItem onClick={run(onShowRex)}>
          <ListItemIcon>
            <PushPinOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Show its Rex sessions
        </MenuItem>
      ) : null}
      {menu && !menu.profile && sessions && sessions.tabIds.length > 0 ? (
        <MenuItem onClick={run(() => void requestCloseTabs(sessions.tabIds))}>
          <ListItemIcon>
            <TabUnselectedOutlinedIcon fontSize="small" />
          </ListItemIcon>
          {sessions.tabIds.length > 1 ? `Close its ${sessions.tabIds.length} tabs` : 'Close its tab'}
        </MenuItem>
      ) : null}
      {menu?.wsl && (
        <MenuItem
          onClick={run(({ profile }) => {
            if (profile) saveWslShellProfile(profile);
          })}
        >
          <ListItemIcon>
            <BookmarkAddOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Save as profile
        </MenuItem>
      )}
      <Divider />
      <MenuItem
        onMouseEnter={() => void loadSettingsDialog()}
        onFocus={() => void loadSettingsDialog()}
        onClick={run(({ profile }) =>
          openSettings({ section: 'local-shells', item: profile?.id }),
        )}
      >
        <ListItemIcon>
          <SettingsOutlinedIcon fontSize="small" />
        </ListItemIcon>
        {menu?.wsl ? 'WSL settings…' : 'Local shell settings…'}
      </MenuItem>
    </Menu>
  );
}
