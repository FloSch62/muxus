import { useEffect } from 'react';
import Divider from '@mui/material/Divider';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import DriveFileRenameOutlineIcon from '@mui/icons-material/DriveFileRenameOutline';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import SaveAsOutlinedIcon from '@mui/icons-material/SaveAsOutlined';
import WorkspacesOutlinedIcon from '@mui/icons-material/WorkspacesOutlined';
import { useUiStore } from '../state/ui.js';
import { useWorkspacesStore } from '../state/workspaces.js';
import { askWorkspaceName, switchWorkspace, type WorkspaceNameAction } from '../workspace-actions.js';
import { selectWorkspaces } from '../workspace-list.js';
import { refreshWorkspaceCatalog, requestWorkspacePresence } from '../workspace-persistence.js';

const LISTED_WORKSPACES = 8;

/** The menu of the workspace name in the top bar: switch, name, or go on to the dialog. */
export function WorkspaceMenu({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const workspaces = useWorkspacesStore((state) => state.workspaces);
  const activeId = useWorkspacesStore((state) => state.activeId);
  const busy = useWorkspacesStore((state) => state.busy);
  const setWorkspacesOpen = useUiStore((state) => state.setWorkspacesOpen);
  const open = !!anchor;
  const active = workspaces.find((workspace) => workspace.id === activeId);

  useEffect(() => {
    if (!open) return;
    requestWorkspacePresence();
    void refreshWorkspaceCatalog().catch(() => undefined);
  }, [open]);

  const askName = (action: WorkspaceNameAction) => {
    onClose();
    void askWorkspaceName(action);
  };

  return (
    <Menu
      open={open}
      anchorEl={anchor}
      onClose={onClose}
      slotProps={{ list: { 'aria-label': 'Workspaces' }, paper: { sx: { mt: 0.5, minWidth: 216, maxWidth: 320 } } }}
    >
      {selectWorkspaces(workspaces, '', 'recent', activeId).slice(0, LISTED_WORKSPACES).map((workspace) => (
        <MenuItem
          key={workspace.id}
          role="menuitemradio"
          aria-checked={workspace.id === activeId}
          disabled={busy}
          onClick={() => {
            onClose();
            void switchWorkspace(workspace);
          }}
        >
          <ListItemIcon>
            {workspace.id === activeId ? <CheckIcon fontSize="small" /> : null}
          </ListItemIcon>
          <ListItemText slotProps={{ primary: { noWrap: true } }}>{workspace.name}</ListItemText>
          {workspace.isLocked ? (
            <LockOutlinedIcon aria-label="Locked" sx={{ ml: 1.5, fontSize: 16, color: 'text.secondary' }} />
          ) : null}
        </MenuItem>
      ))}
      {workspaces.length > 0 ? <Divider /> : null}
      <MenuItem disabled={busy} onClick={() => askName({ kind: 'new-window' })}>
        <ListItemIcon>
          <AddIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText>New workspace…</ListItemText>
      </MenuItem>
      <MenuItem disabled={busy} onClick={() => askName({ kind: 'save-as' })}>
        <ListItemIcon>
          <SaveAsOutlinedIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText>Save a copy as…</ListItemText>
      </MenuItem>
      <MenuItem
        disabled={!active || busy}
        onClick={() => {
          if (active) askName({ kind: 'rename', id: active.id, previousName: active.name });
        }}
      >
        <ListItemIcon>
          <DriveFileRenameOutlineIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText slotProps={{ primary: { noWrap: true } }}>
          {active ? `Rename ${active.name}…` : 'Rename…'}
        </ListItemText>
      </MenuItem>
      <Divider />
      <MenuItem
        onClick={() => {
          onClose();
          setWorkspacesOpen(true);
        }}
      >
        <ListItemIcon>
          <WorkspacesOutlinedIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText>Manage workspaces…</ListItemText>
      </MenuItem>
    </Menu>
  );
}
