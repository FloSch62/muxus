import type { ReactNode } from 'react';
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
import HandymanOutlinedIcon from '@mui/icons-material/HandymanOutlined';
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
  managedHostDisplayName,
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
import { NestedMenu, Submenu } from '../NestedMenu.js';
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

/** What the menu does with the hosts selected together. */
export interface HostSelectionActions {
  count: number;
  onOpen: () => void;
  onEdit: () => void;
  onMove: () => void;
  onRunScript: () => void;
  onDelete: () => void;
}

interface HostMenuProps {
  menu: HostMenuState;
  onClose: () => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (delta: -1 | 1) => void;
  onDelete: (host: SavedManagedHost) => void;
  onMoveToFolder: (host: SavedManagedHost) => void;
  onRunScript: (host: SavedManagedHost) => void;
}

/** The menu of a host, or of the selection of several it belongs to. */
export function HostContextMenu({
  menu,
  selection,
  ...props
}: Omit<HostMenuProps, 'menu'> & {
  menu: HostMenuState | null;
  selection?: HostSelectionActions;
}) {
  if (!menu) return null;
  return selection ? (
    <SelectedHostsMenu menu={menu} selection={selection} onClose={props.onClose} />
  ) : (
    <HostMenu menu={menu} {...props} />
  );
}

function menuPlace({ anchor, position }: HostMenuState) {
  return {
    open: true,
    anchorEl: position ? undefined : anchor,
    anchorReference: position ? ('anchorPosition' as const) : ('anchorEl' as const),
    anchorPosition: position,
  };
}

function editHost(host: SavedManagedHost): void {
  useUiStore
    .getState()
    .setHostEditor(
      host.kind === 'ssh'
        ? { mode: 'edit', entry: host.entry }
        : { mode: 'edit-profile', entry: host.entry },
    );
}

/** Every row names what it acts on: all of the hosts, or the one under the pointer. */
function SelectedHostsMenu({
  menu,
  selection,
  onClose,
}: {
  menu: HostMenuState;
  selection: HostSelectionActions;
  onClose: () => void;
}) {
  const hosts = `${selection.count} hosts`;
  const run = (action: () => void) => () => {
    action();
    onClose();
  };
  return (
    <Menu {...menuPlace(menu)} onClose={onClose} slotProps={{ paper: { sx: { maxWidth: 360 } } }}>
      <MenuItem
        onMouseEnter={() => void loadTerminalViewImpl()}
        onFocus={() => void loadTerminalViewImpl()}
        onClick={run(selection.onOpen)}
      >
        <ListItemIcon><PlayArrowOutlinedIcon /></ListItemIcon>
        <ListItemText>Open {hosts}</ListItemText>
      </MenuItem>
      <Divider />
      <MenuItem
        onMouseEnter={() => void loadHostBulkEditDialog()}
        onFocus={() => void loadHostBulkEditDialog()}
        onClick={run(selection.onEdit)}
      >
        <ListItemIcon><EditNoteOutlinedIcon /></ListItemIcon>
        <ListItemText>Edit {hosts}…</ListItemText>
      </MenuItem>
      {/* One host has a fuller editor than several at once. */}
      <MenuItem
        onMouseEnter={() => void loadHostEditorDialog()}
        onFocus={() => void loadHostEditorDialog()}
        onClick={run(() => editHost(menu.host))}
      >
        <ListItemIcon><EditOutlinedIcon /></ListItemIcon>
        <ListItemText slotProps={{ primary: { noWrap: true } }}>
          Edit {managedHostDisplayName(menu.host)}…
        </ListItemText>
      </MenuItem>
      <MenuItem
        onMouseEnter={() => void loadFolderDialog()}
        onFocus={() => void loadFolderDialog()}
        onClick={run(selection.onMove)}
      >
        <ListItemIcon><DriveFileMoveOutlinedIcon /></ListItemIcon>
        <ListItemText>Move {hosts}…</ListItemText>
      </MenuItem>
      <MenuItem onClick={run(selection.onRunScript)}>
        <ListItemIcon><TerminalOutlinedIcon /></ListItemIcon>
        <ListItemText>Run script on {hosts}…</ListItemText>
      </MenuItem>
      <Divider />
      <MenuItem onClick={run(selection.onDelete)} sx={{ color: 'error.main' }}>
        <ListItemIcon sx={{ color: 'inherit' }}><DeleteOutlineIcon /></ListItemIcon>
        <ListItemText>Delete {hosts}…</ListItemText>
      </MenuItem>
    </Menu>
  );
}

function HostMenu({
  menu,
  onClose,
  canMoveUp,
  canMoveDown,
  onMove,
  onDelete,
  onMoveToFolder,
  onRunScript,
}: HostMenuProps) {
  const { host } = menu;
  const platform = useAppInfo().data?.platform;
  const setHostEditor = useUiStore((s) => s.setHostEditor);
  const setHostOrganizer = useUiStore((s) => s.setHostOrganizer);
  const { data: savedData } = useSavedHostProfiles();
  const copyAction = managedHostCopyCommand(host, savedData?.profiles);

  /** Every item closes the menu, so each handler is wrapped once here. */
  const run = (action: (host: SavedManagedHost) => unknown) => () => {
    void action(host);
    onClose();
  };

  // Offered where Rex or tmux has been found before: what a host runs is not known until it is connected.
  const rexHost = environmentHostForManaged(host);
  const rexRecord = useRexHostsStore((state) => (rexHost ? state.hosts[rexHost.key] : undefined));
  const rexLinks = useRexHostsStore((state) => state.links);
  /** The servers found on it that a tab can be a session of. A tmux too old to attach to is not one. */
  const keptServers = (['rex', 'tmux'] as const).filter(
    (server) => recordHasServer(rexRecord, server) && !(server === 'tmux' && rexRecord?.tmux?.unsupported),
  );
  /**
   * Connecting starts a session Rex or tmux keeps here, as new terminals are
   * set to: the menu then names the way to an ordinary session, which nothing
   * else does.
   */
  const newTerminals = usePrefsStore((state) => state.newTerminals);
  const connectsIn =
    (newTerminals === 'rex' || newTerminals === 'tmux') &&
    sessionServersOf(rexRecord).includes(newTerminals) &&
    (host.kind === 'ssh' || (host.entry.profile.kind === 'ssh' && !host.entry.profile.environment))
      ? newTerminals
      : undefined;
  /** The tabs of this window open to the host, which the menu closes together. */
  const hostKey = managedHostKey(host);
  const openTabs = useTabsStore((state) =>
    state.tabs.reduce((count, tab) => count + (tabHostKey(tab) === hostKey ? 1 : 0), 0),
  );

  /** A saved page: it is opened, not connected, and a browser can show it too. */
  const page = host.kind === 'profile' && host.entry.profile.kind === 'web' ? host.entry : undefined;
  const browserOffer = useWebBrowserOffer(page);
  /** A page set to open in the browser: that is what opening it does, and the tab is the other way. */
  const browserFirst = page?.profile.kind === 'web' && page.profile.openInBrowser === true && !!browserOffer;

  const systemHost = managedHostUsesSystemOpenSsh(host);
  const systemOnWindows = systemHost && platform === 'win32';
  // These hosts are only read over a terminal's login; nothing can dial one just for this.
  const environmentsUnavailable = systemOnWindows
    ? SYSTEM_OPENSSH_WINDOWS_UNAVAILABLE
    : systemHost && rexHost && !liveConnectionFor(rexHost)
      ? 'Connect a terminal to this host first'
      : undefined;

  /** What few people need, out of the way of the rest. Only an SSH host has any of it. */
  const tools: ReactNode[] = [];
  if (rexHost) {
    tools.push(
      <MenuItem
        key="workloads"
        onMouseEnter={() => void loadEnvironmentsPanel()}
        onFocus={() => void loadEnvironmentsPanel()}
        disabled={!!environmentsUnavailable}
        onClick={run(() => showHostEnvironments(rexHost))}
      >
        <ListItemIcon><ViewInArOutlinedIcon /></ListItemIcon>
        <ListItemText secondary={environmentsUnavailable}>{ENVIRONMENTS_PANEL_LABEL}</ListItemText>
      </MenuItem>,
      <MenuItem key="script" disabled={systemHost} onClick={run(onRunScript)}>
        <ListItemIcon><TerminalOutlinedIcon /></ListItemIcon>
        <ListItemText secondary={systemHost ? SYSTEM_OPENSSH_UNAVAILABLE : undefined}>Run script…</ListItemText>
      </MenuItem>,
    );
    for (const server of keptServers) {
      tools.push(
        <MenuItem
          key={`connect-in-${server}`}
          onMouseEnter={() => void loadTerminalViewImpl()}
          onFocus={() => void loadTerminalViewImpl()}
          disabled={systemHost}
          onClick={run(() => connectInRex(rexHost, server))}
        >
          <ListItemIcon><RestoreOutlinedIcon /></ListItemIcon>
          <ListItemText secondary={systemHost ? SYSTEM_OPENSSH_UNAVAILABLE : 'A shell that keeps running'}>
            Connect in {serverName(server)} session
          </ListItemText>
        </MenuItem>,
      );
    }
    if (!rexRecord && !systemHost) {
      tools.push(
        <MenuItem
          key="look"
          onClick={run(() =>
            // Connects, which asks what the login needs, and reads what the host keeps running.
            addRexHost(rexHost).then((result) => {
              if (!result.added && result.problem) showToast('info', result.problem);
            }),
          )}
        >
          <ListItemIcon><RestoreOutlinedIcon /></ListItemIcon>
          <ListItemText>Look for Rex and tmux sessions</ListItemText>
        </MenuItem>,
      );
    }
    // A host that merely has tmux installed lists nothing: it gets the way in above, and no more.
    if (rexRecord && recordListed(rexRecord) && !systemHost) {
      tools.push(
        ...rexHostMenuItems({
          rex: { host: rexHost, record: rexRecord, link: rexLinkOf(rexLinks, rexHost) },
          run,
          icons: true,
          compact: true,
        }),
      );
    }
    // Its sessions were taken out of the sidebar: the menu puts them back.
    if (rexRecord?.hidden) {
      tools.push(
        <MenuItem key="show" onClick={run(() => useRexHostsStore.getState().setHidden(rexHost.key, false))}>
          <ListItemIcon><PushPinOutlinedIcon /></ListItemIcon>
          <ListItemText>Show its {keptServersLabel(rexRecord)} sessions</ListItemText>
        </MenuItem>,
      );
    }
    tools.push(<Divider key="management" />);
    for (const [kind, label, icon] of [
      ['gnmi', 'gNMI', <SensorsOutlinedIcon key="icon" />],
      ['netconf', 'NETCONF', <AccountTreeOutlinedIcon key="icon" />],
    ] as const) {
      tools.push(
        <MenuItem
          key={kind}
          onMouseEnter={() => void loadHostEditorDialog()}
          onFocus={() => void loadHostEditorDialog()}
          onClick={run(() => setHostEditor(managementHostPrefill(host, kind, savedData?.profiles ?? [])))}
        >
          <ListItemIcon>{icon}</ListItemIcon>
          <ListItemText>Add {label} host for it…</ListItemText>
        </MenuItem>,
      );
    }
  }

  return (
    <NestedMenu {...menuPlace(menu)} onClose={onClose}>
      <MenuItem
        onMouseEnter={() => void loadTerminalViewImpl()}
        onFocus={() => void loadTerminalViewImpl()}
        onClick={run(() => connectManagedHost(host))}
      >
        <ListItemIcon>{browserFirst ? <PublicOutlinedIcon /> : <PlayArrowOutlinedIcon />}</ListItemIcon>
        <ListItemText>{browserFirst ? browserOffer?.label : page ? 'Open' : 'Connect'}</ListItemText>
      </MenuItem>
      {page && browserFirst ? (
        <MenuItem onClick={run(() => connectSavedHost(page, undefined, { inTab: true }))}>
          <ListItemIcon><PlayArrowOutlinedIcon /></ListItemIcon>
          <ListItemText>Open in tab</ListItemText>
        </MenuItem>
      ) : null}
      {connectsIn ? (
        <MenuItem
          onMouseEnter={() => void loadTerminalViewImpl()}
          onFocus={() => void loadTerminalViewImpl()}
          onClick={run(() => connectManagedHost(host, undefined, { plain: true }))}
        >
          <ListItemIcon><TerminalOutlinedIcon /></ListItemIcon>
          <ListItemText>Connect without {serverName(connectsIn)}</ListItemText>
        </MenuItem>
      ) : null}
      <MenuItem
        onMouseEnter={() => void loadTerminalViewImpl()}
        onFocus={() => void loadTerminalViewImpl()}
        onClick={run(openManagedHostInNewWindow)}
      >
        <ListItemIcon><OpenInNewOutlinedIcon /></ListItemIcon>
        <ListItemText>Open in new window</ListItemText>
      </MenuItem>
      {page && browserOffer && !browserFirst ? (
        <MenuItem onClick={run(() => openWebHostInBrowser(page))}>
          <ListItemIcon><PublicOutlinedIcon /></ListItemIcon>
          <ListItemText>{browserOffer.label}</ListItemText>
        </MenuItem>
      ) : null}
      {managedHostSupportsSftp(host) ? (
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
          <ListItemIcon><FolderOpenOutlinedIcon /></ListItemIcon>
          <ListItemText secondary={systemOnWindows ? SYSTEM_OPENSSH_WINDOWS_UNAVAILABLE : undefined}>
            Open file browser
          </ListItemText>
        </MenuItem>
      ) : null}
      <Divider />
      <MenuItem
        onMouseEnter={() => void loadHostEditorDialog()}
        onFocus={() => void loadHostEditorDialog()}
        onClick={run(editHost)}
      >
        <ListItemIcon><EditOutlinedIcon /></ListItemIcon>
        <ListItemText>Edit host…</ListItemText>
      </MenuItem>
      <MenuItem
        onMouseEnter={() => void loadHostEditorDialog()}
        onFocus={() => void loadHostEditorDialog()}
        onClick={run(() =>
          setHostEditor(
            host.kind === 'ssh'
              ? { mode: 'duplicate', entry: host.entry }
              : { mode: 'duplicate-profile', entry: host.entry },
          ),
        )}
      >
        <ListItemIcon><LibraryAddOutlinedIcon /></ListItemIcon>
        <ListItemText>Duplicate…</ListItemText>
      </MenuItem>
      <MenuItem
        onMouseEnter={() => void loadHostOrganizationDialog()}
        onFocus={() => void loadHostOrganizationDialog()}
        onClick={run(() => setHostOrganizer(host.entry))}
      >
        <ListItemIcon><PaletteOutlinedIcon /></ListItemIcon>
        <ListItemText>Color &amp; icon…</ListItemText>
      </MenuItem>
      {/* The keyboard and assistive-tech equivalent of dragging a host — the
          tree must not need a mouse to be organized. */}
      <Submenu label="Move" icon={<DriveFileMoveOutlinedIcon />}>
        <MenuItem
          onMouseEnter={() => void loadFolderDialog()}
          onFocus={() => void loadFolderDialog()}
          onClick={run(onMoveToFolder)}
        >
          <ListItemIcon><DriveFileMoveOutlinedIcon /></ListItemIcon>
          <ListItemText>To folder…</ListItemText>
        </MenuItem>
        <MenuItem disabled={!canMoveUp} onClick={run(() => onMove(-1))}>
          <ListItemIcon><KeyboardArrowUpIcon /></ListItemIcon>
          <ListItemText>Up</ListItemText>
        </MenuItem>
        <MenuItem disabled={!canMoveDown} onClick={run(() => onMove(1))}>
          <ListItemIcon><KeyboardArrowDownIcon /></ListItemIcon>
          <ListItemText>Down</ListItemText>
        </MenuItem>
      </Submenu>
      <MenuItem
        onClick={run(() =>
          copyToClipboard(copyAction.text).then((ok) => {
            if (ok) showToast('success', `Copied "${copyAction.text}"`);
          }),
        )}
      >
        <ListItemIcon><ContentCopyIcon /></ListItemIcon>
        <ListItemText>{copyAction.label}</ListItemText>
      </MenuItem>
      <Divider />
      {tools.length > 0 ? (
        <Submenu label="Tools" icon={<HandymanOutlinedIcon />}>
          {tools}
        </Submenu>
      ) : null}
      {tools.length > 0 ? <Divider /> : null}
      {openTabs > 0 ? (
        <MenuItem
          onClick={run(() =>
            requestCloseTabs(
              useTabsStore
                .getState()
                .tabs.filter((tab) => tabHostKey(tab) === hostKey)
                .map((tab) => tab.id),
            ),
          )}
        >
          <ListItemIcon><TabUnselectedOutlinedIcon /></ListItemIcon>
          <ListItemText>{openTabs > 1 ? `Close its ${openTabs} tabs` : 'Close its tab'}</ListItemText>
        </MenuItem>
      ) : null}
      <MenuItem onClick={run(onDelete)} sx={{ color: 'error.main' }}>
        <ListItemIcon sx={{ color: 'inherit' }}><DeleteOutlineIcon /></ListItemIcon>
        <ListItemText>Delete host…</ListItemText>
      </MenuItem>
    </NestedMenu>
  );
}
