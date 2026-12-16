import Divider from '@mui/material/Divider';
import ListItemIcon from '@mui/material/ListItemIcon';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import AddIcon from '@mui/icons-material/Add';
import BookmarkAddOutlinedIcon from '@mui/icons-material/BookmarkAddOutlined';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import PlayArrowOutlinedIcon from '@mui/icons-material/PlayArrowOutlined';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import StopCircleOutlinedIcon from '@mui/icons-material/StopCircleOutlined';
import TabUnselectedOutlinedIcon from '@mui/icons-material/TabUnselectedOutlined';
import TerminalIcon from '@mui/icons-material/Terminal';
import { loadFolderDialog, loadSettingsDialog } from '../../lazy-features.js';
import {
  saveWslShellProfile,
  useWslActionPending,
  useWslActions,
  useWslDistribution,
} from '../../local-shell-launchers.js';
import { askNewRexSession } from '../../rex-actions.js';
import { serverName, startableServersOf } from '../../rex-sessions.js';
import { openLocalShellProfile, openLocalTerminal, requestCloseTabs } from '../../session-actions.js';
import type { HostSessions } from '../../sidebar-sessions.js';
import type { EnvironmentHost } from '../../state/environments.js';
import type { LocalShellProfileConfig } from '../../state/prefs.js';
import { useRexHostsStore } from '../../state/rex-hosts.js';
import { usePrefsStore } from '../../state/prefs.js';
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
  wslHost,
}: {
  menu: LocalShellMenuState | null;
  onClose: () => void;
  /** The WSL distribution the row stands for, where it is the one that lists what the distribution keeps. */
  wslHost?: EnvironmentHost;
  /** What runs where the row stands for: on this computer, or in a WSL distribution. */
  sessions?: HostSessions;
  /** The row's Rex sessions were taken out of the sidebar. */
  rexHidden?: boolean;
  onShowRex?: () => void;
}) {
  const openSettings = useUiStore((s) => s.openSettings);
  const setFolderDialog = useUiStore((s) => s.setFolderDialog);
  // A distribution is listed with the hosts, and filed in a folder like one.
  const wslFolder = usePrefsStore((state) =>
    wslHost ? (state.wslHostPlacement[wslHost.key]?.group ?? '') : '',
  );
  const distribution = useWslDistribution(menu?.profile ?? {});
  const wslActions = useWslActions();
  const wslPending = useWslActionPending(distribution?.name);
  // A running distribution that keeps nothing yet is not listed with its
  // servers, and can still take a first session.
  const wslRecord = useRexHostsStore((state) => (wslHost ? state.hosts[wslHost.key] : undefined));
  const wslLink = useRexHostsStore((state) => (wslHost ? state.links[wslHost.key] : undefined));
  const firstSessions =
    wslHost && distribution?.running && !sessions?.rex && !rexHidden
      ? startableServersOf(wslRecord, wslLink)
      : [];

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
          profile
            ? openLocalShellProfile(profile, undefined, { plain: true })
            : openLocalTerminal(undefined, { plain: true }),
        )}
      >
        <ListItemIcon>
          <TerminalIcon fontSize="small" />
        </ListItemIcon>
        {/* Beside "New Rex session" the row's own entry says which kind it opens. */}
        {menu && !menu.profile ? 'New terminal' : 'Open'}
      </MenuItem>
      {menu && sessions?.rex
        ? rexHostMenuItems({
            rex: sessions.rex,
            run: (action) => run(() => void action()),
            icons: true,
          })
        : null}
      {menu && wslHost
        ? firstSessions.map((server) => (
            <MenuItem key={server} onClick={run(() => void askNewRexSession(wslHost, server))}>
              <ListItemIcon>
                <AddIcon fontSize="small" />
              </ListItemIcon>
              New {serverName(server)} session…
            </MenuItem>
          ))
        : null}
      {menu && rexHidden && onShowRex ? (
        <MenuItem onClick={run(onShowRex)}>
          <ListItemIcon>
            <PushPinOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Show its Rex sessions
        </MenuItem>
      ) : null}
      {menu && sessions && sessions.tabIds.length > 0 ? (
        <MenuItem onClick={run(() => void requestCloseTabs(sessions.tabIds))}>
          <ListItemIcon>
            <TabUnselectedOutlinedIcon fontSize="small" />
          </ListItemIcon>
          {sessions.tabIds.length > 1 ? `Close its ${sessions.tabIds.length} tabs` : 'Close its tab'}
        </MenuItem>
      ) : null}
      {distribution && !distribution.kept ? (
        <MenuItem disabled={wslPending} onClick={run(() => wslActions.start(distribution.name))}>
          <ListItemIcon>
            <PlayArrowOutlinedIcon fontSize="small" />
          </ListItemIcon>
          {distribution.running ? 'Keep running in background' : 'Start in background'}
        </MenuItem>
      ) : null}
      {distribution && distribution.running !== false ? (
        <MenuItem disabled={wslPending} onClick={run(() => wslActions.stop(distribution.name))}>
          <ListItemIcon>
            <StopCircleOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Stop…
        </MenuItem>
      ) : null}
      {menu && wslHost ? (
        <MenuItem
          onMouseEnter={() => void loadFolderDialog()}
          onFocus={() => void loadFolderDialog()}
          onClick={run(({ profile }) =>
            setFolderDialog({
              mode: 'move-hosts',
              hostKeys: [wslHost.key],
              hostName: profile?.name.trim() || wslHost.label,
              currentPath: wslFolder,
            }),
          )}
        >
          <ListItemIcon>
            <DriveFileMoveOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Move to folder…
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
