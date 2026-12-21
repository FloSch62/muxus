import {
  usePrefsStore,
  type KeptTabCloseAction,
  type NewTerminalKind,
  type RexOpenLinks,
} from '../state/prefs.js';
import { RowSelect, SettingRow, SettingsGroup, SettingsPage } from './SettingsLayout.js';
import { PreferenceSwitch } from './SettingsControls.js';

const KEPT_TAB_CLOSE_OPTIONS = [
  ['ask', 'Ask every time'],
  ['detach', 'Detach'],
  ['end', 'End terminal'],
] as const satisfies ReadonlyArray<readonly [KeptTabCloseAction, string]>;

const NEW_TERMINAL_OPTIONS = [
  ['normal', 'Normal'],
  ['rex', 'Rex sessions, where available'],
  ['tmux', 'tmux sessions, where available'],
  ['ask', 'Ask'],
] as const satisfies ReadonlyArray<readonly [NewTerminalKind, string]>;

const REX_OPEN_LINK_OPTIONS = [
  ['ask', 'Ask first'],
  ['open', 'Open in the browser'],
  ['never', 'Never'],
] as const satisfies ReadonlyArray<readonly [RexOpenLinks, string]>;
export function RexSection() {
  const prefs = usePrefsStore();

  return (
    <SettingsPage
      title="Rex & tmux"
      description="Detach from a terminal to keep it running on its host and reconnect from any client."
    >
      <SettingsGroup title="Sessions">
        <SettingRow
          label="Monitor Rex and tmux on all listed hosts"
          labelFor="settings-rex-stay-connected"
          description="Keep SSH connections open in the background, even after the last tab closes. By default, Muxus shows the last known sessions. To monitor just one host, right-click it in the sidebar."
          control={<PreferenceSwitch id="settings-rex-stay-connected" prefs={prefs} name="rexStayConnected" />}
        />
        <SettingRow
          label="New terminals"
          description="Rex and tmux start a new session where available and open a normal terminal elsewhere. Ask opens a normal terminal and lets you choose the kind from the + on a row."
          control={
            <RowSelect<NewTerminalKind>
              id="settings-new-terminals"
              label="New terminals"
              value={prefs.newTerminals}
              onChange={(newTerminals) => prefs.set({ newTerminals })}
              options={NEW_TERMINAL_OPTIONS}
            />
          }
        />
        <SettingRow
          label="Close button on tabs and panes"
          description="Choose what × does in Rex and tmux. Detach leaves the terminal running. End terminal stops just that terminal for everyone."
          control={
            <RowSelect<KeptTabCloseAction>
              id="settings-kept-tab-close"
              label="Close button on tabs and panes"
              value={prefs.keptTabCloseAction}
              onChange={(keptTabCloseAction) => prefs.set({ keptTabCloseAction })}
              options={KEPT_TAB_CLOSE_OPTIONS}
            />
          }
        />
        <SettingRow
          label="Confirm before ending a Rex or tmux session or terminal"
          labelFor="settings-confirm-rex-end"
          description="Ask before stopping programs on the host, including when × is set to End terminal. With Ask every time, choosing End terminal confirms the action."
          control={<PreferenceSwitch id="settings-confirm-rex-end" prefs={prefs} name="confirmRexEnd" />}
        />
      </SettingsGroup>

      <SettingsGroup title="Opening links">
        <SettingRow
          label="Links programs ask to open"
          description="A program in a Rex terminal can ask for a link to be opened on this computer, with rex open or as its browser: the sign-in page of a command-line tool, the address of a server it started. Ask first shows the link and where it leads before the browser opens. A port of a far host the link needs is forwarded to this computer for it. Never tells the program that it was not opened."
          control={
            <RowSelect<RexOpenLinks>
              id="settings-rex-open-links"
              label="Links programs ask to open"
              value={prefs.rexOpenLinks}
              onChange={(rexOpenLinks) => prefs.set({ rexOpenLinks })}
              options={REX_OPEN_LINK_OPTIONS}
            />
          }
        />
      </SettingsGroup>
    </SettingsPage>
  );
}
