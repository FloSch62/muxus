import type { ComponentType } from 'react';
import Box from '@mui/material/Box';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import SvgIcon, { type SvgIconProps } from '@mui/material/SvgIcon';
import AddIcon from '@mui/icons-material/Add';
import CropSquareOutlinedIcon from '@mui/icons-material/CropSquareOutlined';
import SaveAsOutlinedIcon from '@mui/icons-material/SaveAsOutlined';
import HorizontalSplitOutlinedIcon from '@mui/icons-material/HorizontalSplitOutlined';
import VerticalSplitOutlinedIcon from '@mui/icons-material/VerticalSplitOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import { choosePane } from '../pane-actions.js';
import { splitBeside, splitCopiesSession } from '../session-actions.js';
import { promptForText } from '../state/dialogs.js';
import { usePrefsStore } from '../state/prefs.js';
import { showErrorToast, showToast } from '../state/toast.js';
import { useWorkspacesStore } from '../state/workspaces.js';
import { nextWorkspaceName, saveSplitAsWorkspace } from '../workspace-persistence.js';
import {
  canHidePane,
  isOnScreen,
  tabLayout,
  tabViewOf,
  useTabsStore,
  type PaneNode,
  type PaneDirection,
  type TerminalTab,
} from '../state/tabs.js';
import { canMoveToNewView } from '../state/tab-views.js';
import { tabTitleHint } from '../tab-titles.js';
import type { StripGroup } from '../state/tab-groups.js';
import { flattenPaneLayout, panesInOrder } from '../state/workspace-layout.js';
import { ChordHint } from './ChordHint.js';
import { splitLabel } from './SplitMenuItems.js';

/** A pane layout in miniature. It takes the text color; the pane in `active` stands out. */
export function LayoutDiagram({ root, active, width = 48 }: { root: PaneNode; active: string; width?: number }) {
  const { panes } = flattenPaneLayout(root);
  const gap = width < 30 ? 2.5 : 1;
  return (
    <Box component="svg" aria-hidden viewBox="0 0 64 42" sx={{ width, flexShrink: 0, display: 'block' }}>
      {panes.map(({ rect, pane }) => (
        <rect
          key={pane.id}
          x={rect.x * 64 + gap}
          y={rect.y * 42 + gap}
          width={Math.max(1, rect.width * 64 - 2 * gap)}
          height={Math.max(1, rect.height * 42 - 2 * gap)}
          fill="currentColor"
          rx={gap + 1}
          opacity={active === pane.id ? 1 : 0.3}
        />
      ))}
    </Box>
  );
}

/**
 * Two rows of tabs side by side, each over panes of its own: the window split
 * into tab views. `side` marks the one that is meant.
 */
export function TabViewIcon({ side, ...props }: SvgIconProps & { side?: 'left' | 'right' }) {
  return (
    <SvgIcon {...props}>
      {side && (
        <rect x={side === 'left' ? 3.8 : 12} y="5.8" width="8.2" height="12.4" rx="1.2" fill="currentColor" opacity="0.3" />
      )}
      <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M12 5v14M5.8 8.7h2.6M14.8 8.7h2.6" />
      </g>
    </SvgIcon>
  );
}
const TabViewLeftIcon = (props: SvgIconProps) => <TabViewIcon side="left" {...props} />;
export const TabViewRightIcon = (props: SvgIconProps) => <TabViewIcon side="right" {...props} />;

/** Bring a tab into view beside the pane its own tab view has in focus. */
const showBesideFocus = (tabId: string, direction: PaneDirection) => {
  const state = useTabsStore.getState();
  const front = tabViewOf(state, tabId)?.front;
  const paneId = state.tabs.find((tab) => tab.id === front)?.paneId ?? state.activePaneId;
  state.placeTabBeside(tabId, paneId, direction);
};

interface PlacementAction {
  label: string;
  Icon: ComponentType<SvgIconProps>;
  run: () => void;
  /** Listed all the same, so that a menu reads alike wherever it is opened. */
  disabled?: boolean;
  /** The keys that do the same. */
  chord?: string;
}

export function placementItems(actions: readonly PlacementAction[], onClose?: () => void) {
  return actions.map(({ label, Icon, run, disabled, chord }) => (
    <MenuItem
      key={label}
      disabled={disabled}
      onClick={() => {
        run();
        onClose?.();
      }}
    >
      <ListItemIcon>
        <Icon fontSize="small" />
      </ListItemIcon>
      <ListItemText>{label}</ListItemText>
      <ChordHint chord={chord} />
    </MenuItem>
  ));
}

/** The keys that split the pane in focus, as the menus and the buttons name them. */
export interface SplitChords {
  right?: string;
  down?: string;
}

async function saveSplit(tabId: string) {
  const { tabs } = useTabsStore.getState();
  const split = tabLayout(useTabsStore.getState(), tabId);
  if (!split) return;
  const { workspaces } = useWorkspacesStore.getState();
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  const titles = panesInOrder(split).map((pane) => tabTitleHint(byId.get(pane.id)!));
  const name = await promptForText({
    title: 'Save split as workspace',
    description: (
      <Stack component="span" spacing={1}>
        <Stack component="span" direction="row" spacing={1.5} sx={{ alignItems: 'center', color: 'text.primary' }}>
          <LayoutDiagram root={split} active={tabId} />
          <Box component="span" sx={{ overflowWrap: 'anywhere' }}>{titles.join(' · ')}</Box>
        </Stack>
        <span>Only these panes will be saved. Your current workspace will stay open.</span>
      </Stack>
    ),
    label: 'Workspace name',
    initialValue: nextWorkspaceName(workspaces),
    confirmLabel: 'Save',
    validate: (value) => {
      if (value.trim().length > 200) return 'Use at most 200 characters.';
      return workspaces.some((item) => item.name.toLocaleLowerCase() === value.trim().toLocaleLowerCase())
        ? 'A workspace with this name already exists.' : null;
    },
  });
  if (!name) return;
  try {
    const saved = await saveSplitAsWorkspace(tabId, name);
    showToast('success', `Saved workspace “${saved.name}”.`);
  } catch (error) {
    showErrorToast(error);
  }
}

export function saveSplitAction(tabId: string): PlacementAction {
  const { ready, busy } = useWorkspacesStore.getState();
  return {
    label: 'Save split as workspace…', Icon: SaveAsOutlinedIcon, disabled: !ready || busy,
    run: () => void saveSplit(tabId),
  };
}

/** Out of sight, a tab comes to a side of the pane in focus. */
const showActions = (tabId: string): PlacementAction[] => [
  { label: 'Show to the right', Icon: VerticalSplitOutlinedIcon, run: () => showBesideFocus(tabId, 'right') },
  { label: 'Show below', Icon: HorizontalSplitOutlinedIcon, run: () => showBesideFocus(tabId, 'down') },
];

/**
 * What the tabs of a host can do together about their place on screen: one of
 * them comes into view, or those in view leave it or have it to themselves.
 * The first is also the button beside the group's name.
 */
export function groupActions({ members, front, placement }: StripGroup): PlacementAction[] {
  if (placement === 'background') return showActions(front.id);
  if (placement === 'single') return [];
  const store = useTabsStore.getState;
  const ids = members.map((tab) => tab.id);
  return [
    { label: 'Hide', Icon: VisibilityOffOutlinedIcon, run: () => void store().hidePanes(ids) },
    { label: 'Show alone', Icon: CropSquareOutlinedIcon, run: () => store().showAlone(ids) },
  ];
}

/**
 * What a tab can do about the tab view it is in: take one of its own on a
 * side of it, or join the row of the tab view beside it.
 */
function tabViewActions(tab: TerminalTab): PlacementAction[] {
  const store = useTabsStore.getState;
  const state = store();
  const views = state.tabViews;
  const at = views.findIndex((view) => view.groups.some((group) => group.key === tab.id));
  if (at < 0) return [];
  const sides = ['left', 'right'] as const;
  const icon = { left: TabViewLeftIcon, right: TabViewRightIcon };
  return [
    ...sides.flatMap((side): PlacementAction[] => {
      const beside = views[at + (side === 'left' ? -1 : 1)];
      return beside
        ? [{ label: `Move to the tab view on the ${side}`, Icon: icon[side], run: () => void store().moveTabToView(tab.id, beside.id) }]
        : [];
    }),
    ...sides.flatMap((side): PlacementAction[] => canMoveToNewView(state, tab.id, { side }) ? [{
      label: `Move to a new tab view on the ${side}`,
      Icon: icon[side],
      run: () => void store().moveTabToNewView(tab.id, { side }),
    }] : []),
  ];
}

/** Keep the two actions from the strip at hand. A background tab comes
 * beside the focused pane, and a visible one splits where it is. */
export function tabPlacementItems(tab: TerminalTab, onClose: () => void, chords: SplitChords) {
  const store = useTabsStore.getState;
  const state = store();
  const views = placementItems(tabViewActions(tab), onClose);
  const layout = tabLayout(state, tab.id) ? [saveSplitAction(tab.id)] : [];
  if (!isOnScreen(state, tab.id)) {
    return { primary: placementItems(showActions(tab.id), onClose), layout: placementItems(layout, onClose), views };
  }
  if (canHidePane(state, tab.id)) {
    layout.unshift(
      { label: 'Show alone', Icon: CropSquareOutlinedIcon, run: () => store().showAlone([tab.id]) },
      { label: 'Hide pane', Icon: VisibilityOffOutlinedIcon, run: () => void store().hidePanes([tab.id]) },
    );
  }
  const copies = splitCopiesSession(tab, usePrefsStore.getState().splitInheritsSession);
  const directions = ['right', 'down'] as const;
  const keys = state.activeId === tab.id ? chords : {};
  const split = directions.map((direction) => ({
    label: splitLabel(true, direction),
    Icon: direction === 'right' ? VerticalSplitOutlinedIcon : HorizontalSplitOutlinedIcon,
    chord: keys[direction],
    run: () => splitBeside(tab, direction),
  }));
  // When a split would ask what to open, "Add pane" is that split.
  const add = tab.profile && tab.tool !== 'new' ? directions.map((direction) => ({
    label: splitLabel(false, direction),
    Icon: AddIcon,
    chord: copies ? undefined : keys[direction],
    run: () => choosePane({ source: tab.id, direction }),
  })) : [];
  return {
    primary: placementItems(copies ? split : add, onClose),
    layout: placementItems(copies ? [...add, ...layout] : layout, onClose),
    views,
  };
}
