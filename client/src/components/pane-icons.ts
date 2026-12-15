import type { ComponentType } from 'react';
import type { SvgIconProps } from '@mui/material/SvgIcon';
import AddIcon from '@mui/icons-material/Add';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined';
import SwapHorizOutlinedIcon from '@mui/icons-material/SwapHorizOutlined';
import TerminalIcon from '@mui/icons-material/Terminal';
import ViewInArOutlinedIcon from '@mui/icons-material/ViewInArOutlined';
import { isKeptTarget, type PaneTool, type SessionProfile } from '@muxus/shared';
import type { TerminalTab } from '../state/tabs.js';
import { environmentTabIcon, hostKindIcon } from './host-kind-icon.js';
import { SourceControlIcon } from './source-control-icon.js';

type IconComponent = ComponentType<SvgIconProps>;

/** The tools a host offers beside its terminals, drawn as the sidebar's rail draws them. */
export const toolIcons: Record<PaneTool, IconComponent> = {
  files: FolderOutlinedIcon,
  ports: SwapHorizOutlinedIcon,
  git: SourceControlIcon,
  workloads: ViewInArOutlinedIcon,
  stats: MonitorHeartOutlinedIcon,
  new: AddIcon,
};

/** The icon of a tab without a session: one of Muxus's own views, or a tab still to be filled. */
export function viewTabIcon(view: 'monitor' | 'hosts' | undefined): IconComponent {
  return view === 'monitor' ? MonitorHeartOutlinedIcon : view === 'hosts' ? GridViewOutlinedIcon : AddIcon;
}

/** What a session of this kind shows: a terminal for a shell, else the protocol's own icon. */
export function sessionKindIcon(kind: SessionProfile['kind'] | 'web'): IconComponent {
  return kind === 'local' || kind === 'ssh' ? TerminalIcon : hostKindIcon(kind);
}

/**
 * The icon of a pane inside its group: what the pane holds. Which host or
 * session it belongs to is the group label's to say.
 */
export function paneIcon(profile: SessionProfile, tool?: PaneTool): IconComponent {
  if (tool) return toolIcons[tool];
  if (profile.kind !== 'local' && profile.kind !== 'ssh') return hostKindIcon(profile.kind);
  // A terminal of a Rex or tmux session is a terminal like any other.
  if (isKeptTarget(profile.environment)) return TerminalIcon;
  return environmentTabIcon(profile) ?? TerminalIcon;
}

/**
 * The icon of a tab, in the strip and on the heading of its pane: its host's.
 * Inside a group the label names the host, so the tab shows what its pane holds.
 */
export function tabIcon(
  tab: TerminalTab,
  grouped: boolean,
  hostIcon: (profile: Exclude<SessionProfile, { kind: 'local' }>) => IconComponent,
): IconComponent {
  const { profile, tool } = tab;
  if (profile === null) return viewTabIcon(tab.view);
  if (grouped) return paneIcon(profile, tool);
  if (tool) return toolIcons[tool];
  return environmentTabIcon(profile) ?? (profile.kind === 'local' ? TerminalIcon : hostIcon(profile));
}
