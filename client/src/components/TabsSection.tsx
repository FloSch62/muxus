import { IS_MAC } from '../platform.js';
import {
  MAX_INACTIVE_PANE_DIM_STRENGTH,
  MIN_INACTIVE_PANE_DIM_STRENGTH,
  clampInactivePaneDimStrength,
  usePrefsStore,
  type TabNumberVisibility,
} from '../state/prefs.js';
import { RowSelect, SettingRow, SettingsGroup, SettingsPage } from './SettingsLayout.js';
import { RowSlider, PreferenceSwitch } from './SettingsControls.js';

export function TabsSection() {
  const prefs = usePrefsStore();
  const dimStrength = clampInactivePaneDimStrength(prefs.inactivePaneDimStrength);

  return (
    <SettingsPage
      title="Tabs & panes"
      description="When tabs close, what they show, and how split panes start and look."
    >
      <SettingsGroup title="Tabs">
        <SettingRow
          label="Confirm before closing a live terminal"
          labelFor="settings-confirm-close"
          description="Closing a local or SSH terminal ends its shell. For persistent terminals, see Rex &amp; tmux."
          control={<PreferenceSwitch id="settings-confirm-close" prefs={prefs} name="confirmCloseConnected" />}
        />
        <SettingRow
          label="Confirm before closing a desktop or device connection"
          labelFor="settings-confirm-disconnect"
          description="Ask before closing an RDP or VNC desktop, a gNMI or NETCONF workbench, or a Telnet or serial console."
          control={<PreferenceSwitch id="settings-confirm-disconnect" prefs={prefs} name="confirmDisconnectOnClose" />}
        />
        <SettingRow
          label="Close the tab when its shell exits"
          labelFor="settings-close-tab-on-exit"
          description="After exit, logout or Ctrl+D, the tab closes instead of offering to reconnect. A shell that exits with an error, a lost connection, a serial console and a pinned tab stay open."
          control={<PreferenceSwitch id="settings-close-tab-on-exit" prefs={prefs} name="closeTabOnCleanExit" />}
        />
        <SettingRow
          label="Show program status on tabs"
          labelFor="settings-program-status"
          description="Programs that report their state with OSC 7501, such as coding agents and long builds, mark their tab while they work, when they wait for you, and when they finish or fail."
          control={<PreferenceSwitch id="settings-program-status" prefs={prefs} name="showProgramStatus" />}
        />
        <SettingRow
          label="Use one tab strip for all panes"
          labelFor="settings-group-tabs"
          description="Tabs start ungrouped. “Show tab groups” at the right end of the tab strip groups them by target or session. Turn this setting off for a separate strip in each pane."
          control={<PreferenceSwitch id="settings-group-tabs" prefs={prefs} name="groupTabs" />}
        />
        <SettingRow
          label="Show tab numbers"
          description="Tab numbers follow the order of the tabs across the window."
          control={
            <RowSelect<TabNumberVisibility>
              id="settings-tab-numbers"
              label="Show tab numbers"
              width={200}
              value={prefs.tabNumberVisibility}
              onChange={(value) => prefs.set({ tabNumberVisibility: value })}
              options={[
                ['shortcut', IS_MAC ? 'While ⌘ is held' : 'While Alt is held'],
                ['always', 'Always'],
              ]}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title="Split panes">
        <SettingRow
          label="New splits continue the current session"
          labelFor="settings-split-inherits"
          description="Splitting opens a second session on the same host (SSH reuses the live connection). Off: the new pane asks what to start. Serial consoles always ask."
          control={<PreferenceSwitch id="settings-split-inherits" prefs={prefs} name="splitInheritsSession" />}
        />
        <SettingRow
          label="Dim inactive panes"
          labelFor="settings-dim-inactive"
          description="Fades every pane except the focused one. Multi-exec panes stay emphasized."
          control={<PreferenceSwitch id="settings-dim-inactive" prefs={prefs} name="dimInactivePanes" />}
        />
        <SettingRow
          label="Dimming strength"
          disabled={!prefs.dimInactivePanes}
          control={
            <RowSlider
              label="Inactive pane dimming strength"
              min={MIN_INACTIVE_PANE_DIM_STRENGTH * 100}
              max={MAX_INACTIVE_PANE_DIM_STRENGTH * 100}
              step={5}
              value={dimStrength * 100}
              display={`${Math.round(dimStrength * 100)}%`}
              disabled={!prefs.dimInactivePanes}
              onChange={(value) => prefs.set({ inactivePaneDimStrength: value / 100 })}
            />
          }
        />
        <SettingRow
          label="Outline the focused pane"
          labelFor="settings-active-pane-border"
          description="A thin accent outline around the pane that has focus."
          control={<PreferenceSwitch id="settings-active-pane-border" prefs={prefs} name="activePaneBorder" />}
        />
      </SettingsGroup>
    </SettingsPage>
  );
}
