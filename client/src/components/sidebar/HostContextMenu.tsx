import Divider from '@mui/material/Divider';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import EditNoteOutlinedIcon from '@mui/icons-material/EditNoteOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import TerminalOutlinedIcon from '@mui/icons-material/TerminalOutlined';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import LibraryAddOutlinedIcon from '@mui/icons-material/LibraryAddOutlined';
import OpenInNewOutlinedIcon from '@mui/icons-material/OpenInNewOutlined';
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined';
import PlayArrowOutlinedIcon from '@mui/icons-material/PlayArrowOutlined';
import PublicOutlinedIcon from '@mui/icons-material/PublicOutlined';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import SensorsOutlinedIcon from '@mui/icons-material/SensorsOutlined';
import ViewInArOutlinedIcon from '@mui/icons-material/ViewInArOutlined';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import RestoreOutlinedIcon from '@mui/icons-material/RestoreOutlined';
import TabUnselectedOutlinedIcon from '@mui/icons-material/TabUnselectedOutlined';
import { useAppInfo } from '../../api/queries.js';
import {
  environmentHostForManaged,
  liveConnectionFor,
  showHostEnvironments,
} from '../../environments.js';
import {
  managedHostUsesSystemOpenSsh,
  SYSTEM_OPENSSH_UNAVAILABLE,
  SYSTEM_OPENSSH_WINDOWS_UNAVAILABLE,
} from '../../system-openssh.js';
import { useSavedHostProfiles } from '../../api/queries.js';
import { managementHostPrefill } from '../host-editor/management-draft.js';
import { copyToClipboard } from '../../clipboard.js';
import { tabHostKey } from '../../host-sessions.js';
import {
  managedHostCopyCommand,
  managedHostKey,
  type SavedManagedHost,
} from '../../managed-hosts.js';
import {
  connectManagedHost,
  connectSavedHost,
  openManagedHostInNewWindow,
  requestCloseTabs,
} from '../../session-actions.js';
import { ENVIRONMENTS_PANEL_LABEL } from '../../panel-names.js';
import { addRexHost, connectInRex, keptServersLabel, serverName, sessionServersOf } from '../../rex-sessions.js';
import { usePrefsStore } from '../../state/prefs.js';
import { recordHasServer, recordListed, rexLinkOf, useRexHostsStore } from '../../state/rex-hosts.js';
import { useTabsStore } from '../../state/tabs.js';
import { openWebHostInBrowser, useWebBrowserOffer } from '../../web-hosts.js';
import {
  loadEnvironmentsPanel,
  loadFolderDialog,
  loadHostBulkEditDialog,
  loadHostEditorDialog,
  loadHostOrganizationDialog,
  loadSftpPanel,
  loadTerminalViewImpl,
} from '../../lazy-features.js';
import { showToast } from '../../state/toast.js';
import { useUiStore } from '../../state/ui.js';
import {
  managedHostSupportsSftp,
  openManagedHostSftp,
} from './host-sftp-action.js';
import { rexHostMenuItems } from './SessionRowMenu.js';

export interface HostMenuState {
  anchor: HTMLElement;
  position?: { top: number; left: number };
  host: SavedManagedHost;
}

export function HostContextMenu({
  menu,
  onClose,
  canMoveUp,
  canMoveDown,
  onMove,
  onDelete,
  onMoveToFolder,
  selectedCount,
  onEditSelected,
  onRunScript,
  onMoveSelected,
  onDeleteSelected,
}: {
  menu: HostMenuState | null;
  onClose: () => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (delta: -1 | 1) => void;
  onDelete: (host: SavedManagedHost) => void;
  onMoveToFolder: (host: SavedManagedHost) => void;
  /** Size of the selection the menu's host belongs to; 0 when it is not selected. */
  selectedCount: number;
  onEditSelected: () => void;
  onMoveSelected: () => void;
  onDeleteSelected: () => void;
  /** Open Scripts for this host, or for the selection it is part of. */
  onRunScript: (host: SavedManagedHost) => void;
}) {
  const platform = useAppInfo().data?.platform;
  const setHostEditor = useUiStore((s) => s.setHostEditor);
  const setHostOrganizer = useUiStore((s) => s.setHostOrganizer);
  const { data: savedData } = useSavedHostProfiles();
  const copyAction = menu
    ? managedHostCopyCommand(menu.host, savedData?.profiles)
    : undefined;

  /** Every item closes the menu, so each handler is wrapped once here. */
  const run = (action: (host: SavedManagedHost) => void) => () => {
    if (menu) action(menu.host);
    onClose();
  };
  // Moving and deleting act on the whole selection the host belongs to, as in
  // a file manager. Editing keeps both, since one host has a fuller editor.
  const forSelection = selectedCount > 1;

  // Offered where Rex or tmux has been found before: what a host runs is not known until it is connected.
  const rexHost = menu ? environmentHostForManaged(menu.host) : undefined;
  const rexRecord = useRexHostsStore((state) => (rexHost ? state.hosts[rexHost.key] : undefined));
  const rexLinks = useRexHostsStore((state) => state.links);
  const hasRex = !!rexRecord;
  /** The servers found on it that a tab can be a session of. A tmux too old to attach to is not one. */
  const keptServers = (['rex', 'tmux'] as const).filter(
    (server) => recordHasServer(rexRecord, server) && !(server === 'tmux' && rexRecord?.tmux?.unsupported),
  );
  /** What keeps its sessions, in words. */
  const kept = keptServersLabel(rexRecord);
  /** Its sessions were taken out of the sidebar: the menu puts them back. */
  const rexHidden = !!rexRecord?.hidden;
  /**
   * Connecting starts a session Rex or tmux keeps here, as new terminals are
   * set to: the menu then names the way to an ordinary session, which nothing
   * else does.
   */
  const newTerminals = usePrefsStore((state) => state.newTerminals);
  const connectsIn =
    (newTerminals === 'rex' || newTerminals === 'tmux') && sessionServersOf(rexRecord).includes(newTerminals)
      ? newTerminals
      : undefined;
  const connectsInRex =
    !!connectsIn &&
    !!menu &&
    (menu.host.kind === 'ssh' || (menu.host.entry.profile.kind === 'ssh' && !menu.host.entry.profile.environment));
  /** The tabs of this window open to the host, which the menu closes together. */
  const hostKey = menu ? managedHostKey(menu.host) : undefined;
  const openTabs = useTabsStore((state) =>
    hostKey ? state.tabs.reduce((count, tab) => count + (tabHostKey(tab) === hostKey ? 1 : 0), 0) : 0,
  );

  /** A saved page: it is opened, not connected, and a browser can show it too. */
  const page = menu?.host.kind === 'profile' && menu.host.entry.profile.kind === 'web' ? menu.host.entry : undefined;
  const browserOffer = useWebBrowserOffer(page);
  /** A page set to open in the browser: that is what opening it does, and the tab is the other way. */
  const browserFirst = page?.profile.kind === 'web' && page.profile.openInBrowser === true && !!browserOffer;

  const systemHost = !!menu && managedHostUsesSystemOpenSsh(menu.host);
  const systemOnWindows = systemHost && platform === 'win32';
  const systemEnvironmentHost = systemHost ? environmentHostForManaged(menu.host) : undefined;
  // These hosts are only read over a terminal's login; nothing can dial one just for this.
  const environmentsUnavailable = systemOnWindows
    ? SYSTEM_OPENSSH_WINDOWS_UNAVAILABLE
    : systemEnvironmentHost && !liveConnectionFor(systemEnvironmentHost)
      ? 'Connect a terminal to this host first'
      : undefined;

  return (
    <Menu
      open={!!menu}
      anchorEl={menu?.position ? undefined : menu?.anchor}
      anchorReference={menu?.position ? 'anchorPosition' : 'anchorEl'}
      anchorPosition={menu?.position}
      onClose={onClose}
    >
      <MenuItem
        onMouseEnter={() => void loadTerminalViewImpl()}
        onFocus={() => void loadTerminalViewImpl()}
        onClick={run(connectManagedHost)}
      >
        <ListItemIcon>
          {browserFirst ? <PublicOutlinedIcon fontSize="small" /> : <PlayArrowOutlinedIcon fontSize="small" />}
        </ListItemIcon>
        {browserFirst ? browserOffer?.label : page ? 'Open' : 'Connect'}
      </MenuItem>
      {page && browserFirst ? (
        <MenuItem onClick={run(() => void connectSavedHost(page, undefined, { inTab: true }))}>
          <ListItemIcon>
            <PlayArrowOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Open in tab
        </MenuItem>
      ) : null}
      {connectsInRex ? (
        <MenuItem
          onMouseEnter={() => void loadTerminalViewImpl()}
          onFocus={() => void loadTerminalViewImpl()}
          onClick={run((host) => connectManagedHost(host, undefined, { plain: true }))}
        >
          <ListItemIcon>
            <TerminalOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Connect without {connectsIn ? serverName(connectsIn) : 'Rex'}
        </MenuItem>
      ) : null}
      <MenuItem
        onMouseEnter={() => void loadTerminalViewImpl()}
        onFocus={() => void loadTerminalViewImpl()}
        onClick={run(openManagedHostInNewWindow)}
      >
        <ListItemIcon>
          <OpenInNewOutlinedIcon fontSize="small" />
        </ListItemIcon>
        Open in new window
      </MenuItem>
      {page && browserOffer && !browserFirst ? (
        <MenuItem onClick={run(() => openWebHostInBrowser(page))}>
          <ListItemIcon>
            <PublicOutlinedIcon fontSize="small" />
          </ListItemIcon>
          {browserOffer.label}
        </MenuItem>
      ) : null}
      {keptServers.map((server) => (
        <MenuItem
          key={`connect-in-${server}`}
          onMouseEnter={() => void loadTerminalViewImpl()}
          onFocus={() => void loadTerminalViewImpl()}
          disabled={systemHost}
          onClick={run(() => {
            if (rexHost) connectInRex(rexHost, server);
          })}
        >
          <ListItemIcon>
            <RestoreOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary={`Connect in ${serverName(server)} session`}
            secondary={systemHost ? SYSTEM_OPENSSH_UNAVAILABLE : 'A shell that keeps running'}
          />
        </MenuItem>
      ))}
      {rexHost && !hasRex && !systemHost && !forSelection ? (
        <MenuItem
          onClick={run(() => {
            // Connects, which asks what the login needs, and reads what the host keeps running.
            void addRexHost(rexHost).then((result) => {
              if (!result.added && result.problem) showToast('info', result.problem);
            });
          })}
        >
          <ListItemIcon>
            <RestoreOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Look for Rex and tmux sessions
        </MenuItem>
      ) : null}
      {/* A host that merely has tmux installed lists nothing: it gets the way in above, and no more. */}
      {rexHost && rexRecord && recordListed(rexRecord) && !systemHost && !forSelection
        ? rexHostMenuItems({
            rex: { host: rexHost, record: rexRecord, link: rexLinkOf(rexLinks, rexHost) },
            run: (action) => run(() => void action()),
            icons: true,
            compact: true,
          })
        : null}
      {rexHidden && !forSelection ? (
        <MenuItem
          onClick={run(() => {
            if (rexHost) useRexHostsStore.getState().setHidden(rexHost.key, false);
          })}
        >
          <ListItemIcon>
            <PushPinOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Show its {kept} sessions
        </MenuItem>
      ) : null}
      {openTabs > 0 && !forSelection ? (
        <MenuItem
          onClick={run(() => {
            const ids = useTabsStore
              .getState()
              .tabs.filter((tab) => tabHostKey(tab) === hostKey)
              .map((tab) => tab.id);
            void requestCloseTabs(ids);
          })}
        >
          <ListItemIcon>
            <TabUnselectedOutlinedIcon fontSize="small" />
          </ListItemIcon>
          {openTabs > 1 ? `Close its ${openTabs} tabs` : 'Close its tab'}
        </MenuItem>
      ) : null}
      {menu && isScriptHost(menu.host) ? (
        <MenuItem disabled={systemHost && !forSelection} onClick={run(onRunScript)}>
          <ListItemIcon>
            <TerminalOutlinedIcon fontSize="small" />
          </ListItemIcon>
          {forSelection ? (
            `Run script on ${selectedCount} selected hosts…`
          ) : systemHost ? (
            <ListItemText primary="Run script…" secondary={SYSTEM_OPENSSH_UNAVAILABLE} />
          ) : (
            'Run script…'
          )}
        </MenuItem>
      ) : null}
      {menu && managedHostSupportsSftp(menu.host) ? (
        <MenuItem
          onMouseEnter={() => {
            void loadTerminalViewImpl();
            void loadSftpPanel();
          }}
          onFocus={() => {
            void loadTerminalViewImpl();
            void loadSftpPanel();
          }}
          disabled={systemOnWindows}
          onClick={run(openManagedHostSftp)}
        >
          <ListItemIcon>
            <FolderOpenOutlinedIcon fontSize="small" />
          </ListItemIcon>
          {systemOnWindows ? (
            <ListItemText
              primary="Open SFTP file browser"
              secondary={SYSTEM_OPENSSH_WINDOWS_UNAVAILABLE}
            />
          ) : (
            'Open SFTP file browser'
          )}
        </MenuItem>
      ) : null}
      {menu && environmentHostForManaged(menu.host) ? (
        <MenuItem
          onMouseEnter={() => void loadEnvironmentsPanel()}
          onFocus={() => void loadEnvironmentsPanel()}
          disabled={!!environmentsUnavailable}
          onClick={run((host) => {
            const environmentHost = environmentHostForManaged(host);
            if (environmentHost) showHostEnvironments(environmentHost);
          })}
        >
          <ListItemIcon>
            <ViewInArOutlinedIcon fontSize="small" />
          </ListItemIcon>
          {environmentsUnavailable ? (
            <ListItemText primary={ENVIRONMENTS_PANEL_LABEL} secondary={environmentsUnavailable} />
          ) : (
            ENVIRONMENTS_PANEL_LABEL
          )}
        </MenuItem>
      ) : null}
      <MenuItem disabled={!canMoveUp} onClick={run(() => onMove(-1))}>
        <ListItemIcon>
          <KeyboardArrowUpIcon fontSize="small" />
        </ListItemIcon>
        Move up
      </MenuItem>
      <MenuItem disabled={!canMoveDown} onClick={run(() => onMove(1))}>
        <ListItemIcon>
          <KeyboardArrowDownIcon fontSize="small" />
        </ListItemIcon>
        Move down
      </MenuItem>
      <Divider />
      {/* The keyboard and assistive-tech equivalent of dragging a host into a
          folder — the tree must not need a mouse to be organized. */}
      <MenuItem
        onMouseEnter={() => void loadFolderDialog()}
        onFocus={() => void loadFolderDialog()}
        onClick={run(forSelection ? onMoveSelected : onMoveToFolder)}
      >
        <ListItemIcon>
          <DriveFileMoveOutlinedIcon fontSize="small" />
        </ListItemIcon>
        {forSelection ? `Move ${selectedCount} selected hosts…` : 'Move to folder…'}
      </MenuItem>
      <MenuItem
        onMouseEnter={() => void loadHostOrganizationDialog()}
        onFocus={() => void loadHostOrganizationDialog()}
        onClick={run((host) => setHostOrganizer(host.entry))}
      >
        <ListItemIcon>
          <PaletteOutlinedIcon fontSize="small" />
        </ListItemIcon>
        Organize, color &amp; icon…
      </MenuItem>
      <MenuItem
        onMouseEnter={() => void loadHostEditorDialog()}
        onFocus={() => void loadHostEditorDialog()}
        onClick={run((host) =>
          setHostEditor(
            host.kind === 'ssh'
              ? { mode: 'edit', entry: host.entry }
              : { mode: 'edit-profile', entry: host.entry },
          ),
        )}
      >
        <ListItemIcon>
          <EditOutlinedIcon fontSize="small" />
        </ListItemIcon>
        Edit host
      </MenuItem>
      {forSelection ? (
        <MenuItem
          onMouseEnter={() => void loadHostBulkEditDialog()}
          onFocus={() => void loadHostBulkEditDialog()}
          onClick={run(onEditSelected)}
        >
          <ListItemIcon>
            <EditNoteOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Edit {selectedCount} selected hosts…
        </MenuItem>
      ) : null}
      <MenuItem
        onMouseEnter={() => void loadHostEditorDialog()}
        onFocus={() => void loadHostEditorDialog()}
        onClick={run((host) =>
          setHostEditor(
            host.kind === 'ssh'
              ? { mode: 'duplicate', entry: host.entry }
              : { mode: 'duplicate-profile', entry: host.entry },
          ),
        )}
      >
        <ListItemIcon>
          <LibraryAddOutlinedIcon fontSize="small" />
        </ListItemIcon>
        Duplicate
      </MenuItem>
      {menu && isSshHost(menu.host) && !forSelection ? (
        <>
          <MenuItem
            onMouseEnter={() => void loadHostEditorDialog()}
            onFocus={() => void loadHostEditorDialog()}
            onClick={run((host) => setHostEditor(managementHostPrefill(host, 'gnmi', savedData?.profiles ?? [])))}
          >
            <ListItemIcon>
              <SensorsOutlinedIcon fontSize="small" />
            </ListItemIcon>
            Add gNMI host for it…
          </MenuItem>
          <MenuItem
            onMouseEnter={() => void loadHostEditorDialog()}
            onFocus={() => void loadHostEditorDialog()}
            onClick={run((host) => setHostEditor(managementHostPrefill(host, 'netconf', savedData?.profiles ?? [])))}
          >
            <ListItemIcon>
              <AccountTreeOutlinedIcon fontSize="small" />
            </ListItemIcon>
            Add NETCONF host for it…
          </MenuItem>
        </>
      ) : null}
      <MenuItem
        onClick={run(() => {
          if (!copyAction) return;
          void copyToClipboard(copyAction.text).then((ok) => {
            if (ok) showToast('success', `Copied "${copyAction.text}"`);
          });
        })}
      >
        <ListItemIcon>
          <ContentCopyIcon fontSize="small" />
        </ListItemIcon>
        {copyAction?.label ?? 'Copy'}
      </MenuItem>
      <Divider />
      <MenuItem
        onClick={run(forSelection ? onDeleteSelected : onDelete)}
        sx={{ color: 'error.main' }}
      >
        <ListItemIcon sx={{ color: 'error.main' }}>
          <DeleteOutlineIcon fontSize="small" />
        </ListItemIcon>
        {forSelection ? `Delete ${selectedCount} selected hosts` : 'Delete host'}
      </MenuItem>
    </Menu>
  );
}

function isSshHost(host: SavedManagedHost): boolean {
  return host.kind === 'ssh' || host.entry.profile.kind === 'ssh';
}

/** Scripts run over SSH: config hosts and SSH hosts saved in Muxus. */
function isScriptHost(host: SavedManagedHost): boolean {
  return host.kind === 'ssh' || host.entry.profile.kind === 'ssh';
}
