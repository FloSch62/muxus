import {
  ENVIRONMENT_REFRESH_SECONDS,
  SOURCE_CONTROL_REFRESH_SECONDS,
  usePrefsStore,
  type SidebarOpenGesture,
} from '../state/prefs.js';
import type { FileOpenGesture } from '../sftp-view.js';
import { RowSelect, SettingRow, SettingsGroup, SettingsPage } from './SettingsLayout.js';
import { SourceControlOffHosts } from './source-control-hosts.js';
import { SrLanguageDownloads } from './sr-language/SrLanguageDownloads.js';
import { PreferenceSwitch } from './SettingsControls.js';

function refreshOptions(values: readonly number[], manual: string) {
  function label(seconds: number) {
    if (seconds === 0) return manual;
    if (seconds < 60) return `Every ${seconds} seconds`;
    return seconds === 60 ? 'Every minute' : `Every ${seconds / 60} minutes`;
  }
  return values.map((seconds) => [seconds, label(seconds)] as const);
}

const ENVIRONMENT_REFRESH_OPTIONS = refreshOptions(ENVIRONMENT_REFRESH_SECONDS, 'Only when connecting');
const SOURCE_CONTROL_REFRESH_OPTIONS = refreshOptions(SOURCE_CONTROL_REFRESH_SECONDS, 'Only when asked');

const SIDEBAR_OPEN_GESTURE_OPTIONS = [
  ['click', 'Single click'],
  ['double-click', 'Double-click'],
] as const satisfies ReadonlyArray<readonly [SidebarOpenGesture, string]>;

export function SidebarSection() {
  const prefs = usePrefsStore();

  return (
    <SettingsPage
      title="Sidebar & files"
      description="How the sidebar opens hosts and files, what it looks for on hosts, and its source control view."
    >
      <SettingsGroup title="Sessions sidebar">
        <SettingRow
          label="Open hosts with"
          description="With double-click, a single click selects a host, as in a file manager. Local terminals open the same way, and Enter opens either way."
          control={
            <RowSelect<SidebarOpenGesture>
              id="settings-sidebar-open-gesture"
              label="Open hosts with"
              value={prefs.sidebarOpenGesture}
              onChange={(sidebarOpenGesture) => prefs.set({ sidebarOpenGesture })}
              options={SIDEBAR_OPEN_GESTURE_OPTIONS}
            />
          }
        />
        <SettingRow
          label="Find containers, clusters and VMs"
          labelFor="settings-discover-environments"
          description="When an SSH session connects, and for this computer when Muxus starts, ask docker, podman, kubectl, pvesh and virsh what runs there, and count it beside the host. Hosts that cannot run commands, such as routers, are never asked."
          control={<PreferenceSwitch id="settings-discover-environments" prefs={prefs} name="discoverEnvironments" />}
        />
        <SettingRow
          label="Refresh containers, clusters and VMs"
          description="How often hosts with a connected session, and this computer, are asked again. The host editor can switch finding them on or off for one host."
          control={
            <RowSelect<number>
              id="settings-environment-refresh"
              label="Refresh containers, clusters and VMs"
              value={prefs.environmentRefreshSeconds}
              onChange={(environmentRefreshSeconds) => prefs.set({ environmentRefreshSeconds })}
              options={ENVIRONMENT_REFRESH_OPTIONS}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title="File browser">
        <SettingRow
          label="Open files and folders with"
          description="A single click shows a file in a temporary tab that the next file takes over; a double-click keeps it. With double-click, a single click only selects, as in a file manager. Ctrl-click and Shift-click select either way."
          control={
            <RowSelect<FileOpenGesture>
              id="settings-file-browser-open-gesture"
              label="Open files and folders with"
              value={prefs.fileBrowserOpenGesture}
              onChange={(fileBrowserOpenGesture) => prefs.set({ fileBrowserOpenGesture })}
              options={SIDEBAR_OPEN_GESTURE_OPTIONS}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title="Nokia SR configs">
        <SettingRow
          label="Check SR OS and SR Linux configs"
          labelFor="settings-sr-language"
          description="Config files of Nokia routers open with completions, descriptions and checks against the YANG models of their release, from the srpls language server. Nothing is downloaded until the editor asks you; a running check of SR OS holds about half a gigabyte of memory and stops three minutes after the last such file closes."
          control={<PreferenceSwitch id="settings-sr-language" prefs={prefs} name="srLanguageServer" />}
        />
        <SettingRow
          label="Downloaded for checking"
          description="Remove the models of a release you no longer need; they download again when a file asks for them."
          stacked
          control={<SrLanguageDownloads />}
        />
      </SettingsGroup>

      <SettingsGroup title="Source control">
        <SettingRow
          label="Show source control"
          labelFor="settings-source-control"
          description="Show the active session’s git repositories in the sidebar. The icon counts changed files even when the view is closed."
          control={<PreferenceSwitch id="settings-source-control" prefs={prefs} name="sourceControlEnabled" />}
        />
        <SettingRow
          label="Read repositories on SSH hosts"
          labelFor="settings-source-control-remote"
          disabled={!prefs.sourceControlEnabled}
          description="Run git on the hosts SSH sessions are connected to, over the session's own connection. Off, only this computer's folders are read. Hosts that cannot run commands, such as routers, are never asked."
          control={<PreferenceSwitch id="settings-source-control-remote" prefs={prefs} name="sourceControlRemote" disabled={!prefs.sourceControlEnabled} />}
        />
        <SettingRow
          label="Refresh source control"
          disabled={!prefs.sourceControlEnabled}
          description="How often to refresh the view and its badge while the window has focus. Choose Only when asked to skip checks while the view is closed."
          control={
            <RowSelect<number>
              id="settings-source-control-refresh"
              label="Refresh source control"
              value={prefs.sourceControlRefreshSeconds}
              onChange={(sourceControlRefreshSeconds) => prefs.set({ sourceControlRefreshSeconds })}
              options={SOURCE_CONTROL_REFRESH_OPTIONS}
            />
          }
        />
        <SettingRow
          label="Hosts without source control"
          disabled={!prefs.sourceControlEnabled}
          description="Hosts git is never run on. Turn one off from its menu in the source control view or in its editor, under Advanced; remove it here to follow this page again."
          stacked
          control={<SourceControlOffHosts disabled={!prefs.sourceControlEnabled} />}
        />
      </SettingsGroup>
    </SettingsPage>
  );
}
