import type { ReactNode } from 'react';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { getContrastRatio } from '@mui/material/styles';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import DriveFileRenameOutlineIcon from '@mui/icons-material/DriveFileRenameOutline';
import EditNoteOutlinedIcon from '@mui/icons-material/EditNoteOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import FlagOutlinedIcon from '@mui/icons-material/FlagOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import HorizontalSplitOutlinedIcon from '@mui/icons-material/HorizontalSplitOutlined';
import LastPageIcon from '@mui/icons-material/LastPage';
import LayersClearOutlinedIcon from '@mui/icons-material/LayersClearOutlined';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import LoginOutlinedIcon from '@mui/icons-material/LoginOutlined';
import OpenInNewOutlinedIcon from '@mui/icons-material/OpenInNewOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutlineOutlined';
import PodcastsOutlinedIcon from '@mui/icons-material/PodcastsOutlined';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import ReplayOutlinedIcon from '@mui/icons-material/ReplayOutlined';
import RestartAltOutlinedIcon from '@mui/icons-material/RestartAltOutlined';
import StopCircleOutlinedIcon from '@mui/icons-material/StopCircleOutlined';
import TerminalIcon from '@mui/icons-material/Terminal';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import VerticalSplitOutlinedIcon from '@mui/icons-material/VerticalSplitOutlined';
import ViewQuiltOutlinedIcon from '@mui/icons-material/ViewQuiltOutlined';
import { isTerminalProfile } from '@muxus/shared';
import { useSavedHostProfiles, useSshConfig } from '../api/queries.js';
import { showFileBrowser } from '../file-browser.js';
import { chordLabels } from '../keymap/hints.js';
import { loadHostEditorDialog } from '../lazy-features.js';
import { editableManagedHostForProfile } from '../managed-hosts.js';
import { canReopen, disconnectsOnClose, memberName } from '../pane-actions.js';
import { closeKeptTab } from '../rex-actions.js';
import { canEndTabTerminal, closeRexSessionTabs, rexSessionTabs, serverName, tabServer } from '../rex-sessions.js';
import {
  duplicateTab, moveTabToNewWindow, openTabInNewWindow, requestCloseTabs, requestForceReconnect, requestLogSessionToFile,
} from '../session-actions.js';
import { useMultiExecStore } from '../state/multi-exec.js';
import { usePrefsStore } from '../state/prefs.js';
import { closableTabIdsToRight, isMultiExecTarget, isRemoteSessionTab, useTabsStore, type TerminalTab } from '../state/tabs.js';
import { useUiStore } from '../state/ui.js';
import { tabTitle } from '../tab-titles.js';
import { saveTerminalOutput } from '../terminal/save-output.js';
import { canSendTextFile, requestSendTextFile } from '../terminal/send-text-file.js';
import { canSendSpecialKey } from '../terminal/special-keys.js';
import { terminalHandle } from '../terminal/terminal-registry.js';
import { statusTextColor } from '../theme.js';
import { ChordHint } from './ChordHint.js';
import { TabViewIcon, tabPlacementItems } from './GroupControls.js';
import { SpecialKeyMenuItem, TerminalMenu, TerminalSubmenu } from './TerminalMenu.js';

const FLAGS = [
  ['Red', '#ef5350'], ['Orange', '#ffa726'], ['Yellow', '#ffee58'], ['Green', '#66bb6a'],
  ['Cyan', '#26c6da'], ['Blue', '#42a5f5'], ['Purple', '#ab47bc'], ['Pink', '#ec407a'],
  ['Remove tab flag', undefined],
] as const;

function TabFlags({ tab, onClose }: { tab: TerminalTab; onClose: () => void }) {
  return (
    <Stack
      component="li"
      role="none"
      direction="row"
      sx={{ alignItems: 'center', pl: 1.25, pr: 0.75, py: 0.25, color: 'text.secondary' }}
    >
      <FlagOutlinedIcon sx={{ fontSize: 17, mr: 0.75 }} />
      {FLAGS.map(([name, color], index) => (
        <Tooltip key={name} title={color ? `Flag tab ${name.toLowerCase()}` : name} disableInteractive>
          <MenuItem
            component="div"
            role="menuitemradio"
            aria-checked={tab.color === color}
            onKeyDown={(event) => {
              // Left and Right choose a flag. Up and Down leave the row in
              // one step via MenuList's normal vertical navigation.
              const options = event.currentTarget.parentElement!.querySelectorAll<HTMLElement>('[role="menuitemradio"]');
              if (event.key === 'ArrowUp') options[0]?.focus();
              if (event.key === 'ArrowDown') options[options.length - 1]?.focus();
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                const delta = event.key === 'ArrowLeft' ? -1 : 1;
                options[(index + delta + options.length) % options.length]?.focus();
              }
            }}
            onClick={() => {
              useTabsStore.getState().update(tab.id, { color: tab.color === color ? undefined : color });
              onClose();
            }}
            sx={{
              flex: 1, p: 0, minWidth: 24, minHeight: 28, borderRadius: '6px', justifyContent: 'center',
              '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: '-2px' },
            }}
          >
            {color ? (
              <Box sx={{
                display: 'grid', placeItems: 'center', bgcolor: color, width: 16, height: 16,
                borderRadius: '50%', border: 1, borderColor: 'divider',
              }}>
                {tab.color === color && (
                  <CheckIcon sx={{ fontSize: 13, color: getContrastRatio(color, '#000') >= 4.5 ? '#000' : '#fff' }} />
                )}
              </Box>
            ) : <BlockOutlinedIcon sx={{ fontSize: 17 }} />}
          </MenuItem>
        </Tooltip>
      ))}
    </Stack>
  );
}

// Inset the highlights and dividers on both levels. Keep the special keys'
// keycaps and the shortcuts in the app's normal keyboard hint typography.
const listSx = {
  '&, & [role="menu"]': { p: '5px' },
  '& [role="menuitem"]': {
    minHeight: 32, px: 1.25, py: 0.5, borderRadius: '6px',
    '& .MuiListItemIcon-root': { minWidth: 28, '& svg': { fontSize: 17 } },
    '& .MuiListItemText-primary': { fontSize: 13, fontWeight: 450, letterSpacing: -0.1 },
    '&.Mui-focusVisible, &[aria-expanded="true"]': { bgcolor: 'action.selected' },
  },
  '&& .MuiDivider-root': { mx: 1, my: 0.625 },
  '@media (max-height: 640px)': {
    '& [role="menuitem"]': { minHeight: 28, py: 0.25 },
    '&& .MuiDivider-root': { my: 0.375 },
  },
};

interface TabContextMenuProps {
  tab: TerminalTab;
  position: { top: number; left: number };
  row: readonly TerminalTab[];
  allTabs: readonly TerminalTab[];
  sharedStrip: boolean;
  onRename: () => void;
  onClose: () => void;
}

export function TabContextMenu({ tab, position, row, allTabs, sharedStrip, onRename, onClose }: TabContextMenuProps) {
  const { id, profile, status } = tab;
  const store = useTabsStore.getState;
  const focused = useTabsStore((s) => s.activeId === id);
  const bindings = usePrefsStore((s) => s.keybindings);
  const chord = (command: string) => focused ? chordLabels(command, bindings)[0] : undefined;
  const multiExec = useMultiExecStore((s) => s.selectedIds.includes(id));
  const { data: config } = useSshConfig(profile?.kind === 'ssh' && profile.useConfig !== false);
  const { data: saved } = useSavedHostProfiles(!!profile && profile.kind !== 'local' && !!profile.profileId);
  const host = profile && editableManagedHostForProfile(profile, config?.hosts ?? [], saved?.profiles ?? []);
  const terminal = !!profile && !tab.tool && isTerminalProfile(profile);
  const closed = status === 'closed';
  const canDuplicate = profile && tab.tool !== 'new' && (closed || canReopen(profile));
  const canBrowse = profile?.kind === 'local' || (profile?.kind === 'ssh' &&
    (status === 'connecting' || status === 'connected') && tab.sftpAvailable !== false);
  const server = tab.tool ? undefined : tabServer(tab);
  const sessionTabs = server ? rexSessionTabs(allTabs, tab).length : 0;
  const disconnect = disconnectsOnClose(tab);
  const others = row.filter((item) => item.id !== id && !item.pinned).map((item) => item.id);
  const right = closableTabIdsToRight(row, id);
  const run = (action: () => unknown) => () => {
    onClose();
    void action();
  };

  const placement = sharedStrip ? tabPlacementItems(tab, onClose, {
    right: chord('pane.split.right'), down: chord('pane.split.down'),
  }) : undefined;
  const moveWindow = (
    <MenuItem
      onMouseEnter={() => void import('../tab-transfer.js')}
      onFocus={() => void import('../tab-transfer.js')}
      onClick={run(() => moveTabToNewWindow(id))}
    >
      <ListItemIcon><DriveFileMoveOutlinedIcon /></ListItemIcon>
      <ListItemText>Move to new window</ListItemText>
    </MenuItem>
  );
  const canOpenWindow = profile && !tab.tool;
  const views = placement?.views ?? [];

  const connection: ReactNode[] = [];
  if (host) {
    connection.push(
      <MenuItem
        key="edit"
        onMouseEnter={() => void loadHostEditorDialog()}
        onFocus={() => void loadHostEditorDialog()}
        onClick={run(() => useUiStore.getState().setHostEditor(
          host.kind === 'ssh' ? { mode: 'edit', entry: host.entry } : { mode: 'edit-profile', entry: host.entry },
        ))}
      >
        <ListItemIcon><EditOutlinedIcon /></ListItemIcon>
        <ListItemText>Edit host…</ListItemText>
      </MenuItem>,
    );
  }
  if (closed && profile?.kind === 'ssh') {
    for (const reattach of ['tmux', 'screen'] as const) {
      connection.push(
        <MenuItem key={reattach} onClick={run(() => store().reconnect([id], { reattach }))}>
          <ListItemIcon><TerminalIcon /></ListItemIcon>
          <ListItemText>Reconnect + {reattach}</ListItemText>
        </MenuItem>,
      );
    }
  }
  // Even a closed SSH tab can reuse a shared transport. Force a fresh one.
  if (isRemoteSessionTab(tab) && (!closed || profile?.kind === 'ssh')) {
    connection.push(
      <MenuItem key="force" onClick={run(() => requestForceReconnect(id))}>
        <ListItemIcon><RestartAltOutlinedIcon /></ListItemIcon>
        <ListItemText>Force reconnect (new connection)</ListItemText>
      </MenuItem>,
    );
  }
  const logging = terminal && status === 'connected' && tab.loggingEnabled !== undefined;
  return (
    <TerminalMenu
      open
      onClose={onClose}
      onContextMenu={(event) => event.preventDefault()}
      anchorReference="anchorPosition"
      anchorPosition={position}
      marginThreshold={8}
      slotProps={{
        // A notification can cover the bottom rows or a flyout in a short window.
        root: { sx: { zIndex: (theme) => theme.zIndex.snackbar + 1 } },
        list: { 'aria-label': `Tab actions for ${tabTitle(tab)}`, dense: true, sx: listSx },
        paper: { sx: { maxHeight: 'calc(100vh - 16px)' } },
      }}
    >
      {closed && (
        <MenuItem onClick={run(() => store().reconnect([id]))}>
          <ListItemIcon><ReplayOutlinedIcon /></ListItemIcon>
          <ListItemText>Reconnect</ListItemText>
        </MenuItem>
      )}
      <MenuItem onClick={run(onRename)}>
        <ListItemIcon><DriveFileRenameOutlineIcon /></ListItemIcon>
        <ListItemText>Rename tab…</ListItemText>
      </MenuItem>
      {canDuplicate && (
        <MenuItem onClick={run(() => duplicateTab(id))}>
          <ListItemIcon><ContentCopyIcon /></ListItemIcon>
          <ListItemText>Duplicate tab</ListItemText>
          <ChordHint chord={chord('tab.duplicate')} />
        </MenuItem>
      )}
      <MenuItem onClick={run(() => store().setPinned(id, !tab.pinned))}>
        <ListItemIcon><PushPinOutlinedIcon sx={{ transform: tab.pinned ? 'rotate(45deg)' : undefined }} /></ListItemIcon>
        <ListItemText>{tab.pinned ? 'Unpin tab' : 'Pin tab'}</ListItemText>
      </MenuItem>
      <TabFlags tab={tab} onClose={onClose} />
      <Divider />
      {placement?.primary}
      {placement && placement.layout.length > 1 ? (
        <TerminalSubmenu label="Pane layout" icon={<ViewQuiltOutlinedIcon />}>
          {placement.layout}
        </TerminalSubmenu>
      ) : placement?.layout}
      {!sharedStrip && row.length > 1 && (
        <>
          <MenuItem onClick={run(() => store().moveTabToNewPane(id, 'right'))}>
            <ListItemIcon><VerticalSplitOutlinedIcon /></ListItemIcon>
            <ListItemText>Move tab to split right</ListItemText>
          </MenuItem>
          <MenuItem onClick={run(() => store().moveTabToNewPane(id, 'down'))}>
            <ListItemIcon><HorizontalSplitOutlinedIcon /></ListItemIcon>
            <ListItemText>Move tab to split down</ListItemText>
          </MenuItem>
        </>
      )}
      {views.length > 0 || canOpenWindow ? (
        <TerminalSubmenu label={views.length ? 'Tab views & windows' : 'New window'} icon={<TabViewIcon />}>
          {views}
          {views.length > 0 && <Divider />}
          {moveWindow}
          {canOpenWindow && (
            <MenuItem onClick={run(() => openTabInNewWindow(id))}>
              <ListItemIcon><OpenInNewOutlinedIcon /></ListItemIcon>
              <ListItemText secondary={server ? 'Keep this tab open here' : 'Start a new session'}>
                Open in new window
              </ListItemText>
            </MenuItem>
          )}
        </TerminalSubmenu>
      ) : moveWindow}
      {(canBrowse || tab.systemOpenSsh || terminal || connection.length > 0) && <Divider />}
      {canBrowse ? (
        <MenuItem onClick={run(() => {
          store().activate(id);
          showFileBrowser();
        })}>
          <ListItemIcon><FolderOutlinedIcon /></ListItemIcon>
          <ListItemText>{profile?.kind === 'local' ? 'Open file browser' : 'Open SFTP file browser'}</ListItemText>
        </MenuItem>
      ) : tab.systemOpenSsh ? (
        <MenuItem disabled>
          <ListItemIcon><FolderOutlinedIcon /></ListItemIcon>
          <ListItemText secondary="Unavailable with system OpenSSH">Open SFTP file browser</ListItemText>
        </MenuItem>
      ) : null}
      {tab.loginSequence && (
        <MenuItem onClick={run(() => terminalHandle(id)?.cancelLoginSequence())}>
          <ListItemIcon><LoginOutlinedIcon /></ListItemIcon>
          <ListItemText>Cancel login sequence</ListItemText>
          <ChordHint chord={chord('terminal.cancel-login-sequence')} />
        </MenuItem>
      )}
      {terminal || connection.length > 1 ? (
        <TerminalSubmenu label="Session actions" icon={<TerminalIcon />}>
          {connection}
          {connection.length > 0 && terminal && <Divider />}
          {isMultiExecTarget(tab) && (
            <MenuItem onClick={run(() => useMultiExecStore.getState().toggleTarget(id))}>
              <ListItemIcon><PodcastsOutlinedIcon color={multiExec ? 'warning' : 'inherit'} /></ListItemIcon>
              <ListItemText>{multiExec ? 'Remove from multi-execution' : 'Add to multi-execution'}</ListItemText>
            </MenuItem>
          )}
          {terminal && canSendTextFile(tab) && (
            <MenuItem onClick={run(() => requestSendTextFile(id))}>
              <ListItemIcon><UploadFileOutlinedIcon /></ListItemIcon>
              <ListItemText>Send text file…</ListItemText>
              <ChordHint chord={chord('terminal.send-text-file')} />
            </MenuItem>
          )}
          {logging && (
            <>
              <Divider />
              <MenuItem onClick={run(() => terminalHandle(id)?.setLogging({ enabled: !tab.loggingEnabled }))}>
                <ListItemIcon>{tab.loggingEnabled ? <StopCircleOutlinedIcon /> : <PlayCircleOutlineIcon />}</ListItemIcon>
                <ListItemText>{tab.loggingEnabled ? 'Stop session logging' : 'Start session logging'}</ListItemText>
              </MenuItem>
              <MenuItem onClick={run(() => tab.logFilePath
                ? terminalHandle(id)?.setLogging({ logToFile: false })
                : requestLogSessionToFile(id))}
              >
                <ListItemIcon>{tab.logFilePath ? <StopCircleOutlinedIcon /> : <EditNoteOutlinedIcon />}</ListItemIcon>
                <ListItemText>{tab.logFilePath ? 'Stop logging to file' : 'Log session to file…'}</ListItemText>
              </MenuItem>
            </>
          )}
          {terminal && (
            <MenuItem onClick={run(() => saveTerminalOutput(id, 'text'))}>
              <ListItemIcon><DescriptionOutlinedIcon /></ListItemIcon>
              <ListItemText>Save output as text…</ListItemText>
              <ChordHint chord={chord('terminal.save-output')} />
            </MenuItem>
          )}
          {server && sessionTabs > 1 && (
            <>
              <Divider />
              <MenuItem onClick={run(() => closeRexSessionTabs(id))}>
                <ListItemIcon><LinkOffIcon /></ListItemIcon>
                <ListItemText secondary={`The ${serverName(server)} session keeps running`}>
                  Detach all {sessionTabs} tabs in this session
                </ListItemText>
              </MenuItem>
            </>
          )}
        </TerminalSubmenu>
      ) : connection}
      {canSendSpecialKey(tab) && <SpecialKeyMenuItem tab={tab} onClose={onClose} />}
      <Divider />
      <MenuItem onClick={run(() => requestCloseTabs([id]))}>
        <ListItemIcon>{server || disconnect ? <LinkOffIcon /> : <CloseIcon />}</ListItemIcon>
        <ListItemText>{server ? 'Detach tab' : disconnect ? 'Disconnect and close tab' : 'Close tab'}</ListItemText>
        {(!tab.activeEditorPath || tab.terminalShown) && <ChordHint chord={chord('tab.close')} />}
      </MenuItem>
      {others.length > 0 && (
        <MenuItem onClick={run(() => requestCloseTabs(others))}>
          <ListItemIcon><LayersClearOutlinedIcon /></ListItemIcon>
          <ListItemText>Close other tabs</ListItemText>
          <Typography variant="caption" color="textSecondary">{others.length}</Typography>
        </MenuItem>
      )}
      {right.length > 0 && (
        <MenuItem onClick={run(() => requestCloseTabs(right))}>
          <ListItemIcon><LastPageIcon /></ListItemIcon>
          <ListItemText>Close tabs to the right</ListItemText>
          <Typography variant="caption" color="textSecondary">{right.length}</Typography>
        </MenuItem>
      )}
      {canEndTabTerminal(tab) && (
        <MenuItem
          sx={{ color: statusTextColor('error') }}
          onClick={run(() => closeKeptTab(tab, memberName(tab, allTabs), 'end'))}
        >
          <ListItemIcon sx={{ color: 'inherit' }}><StopCircleOutlinedIcon /></ListItemIcon>
          <ListItemText>End terminal…</ListItemText>
        </MenuItem>
      )}
    </TerminalMenu>
  );
}
