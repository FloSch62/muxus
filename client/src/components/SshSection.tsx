import { DEFAULT_SSH_KEEPALIVE_INTERVAL_SECONDS, usePrefsStore, type NewSshHostStorage } from '../state/prefs.js';
import { LinkHandlerSettings } from './LinkHandlerSettings.js';
import { RowSelect, SettingRow, SettingsGroup, SettingsPage } from './SettingsLayout.js';
import { X11Settings } from './X11Settings.js';
import { PreferenceSwitch } from './SettingsControls.js';

const SSH_KEEPALIVE_OPTIONS: ReadonlyArray<readonly [number, string]> = [
  [0, 'SSH configuration only'],
  [15, 'Every 15 seconds'],
  [DEFAULT_SSH_KEEPALIVE_INTERVAL_SECONDS, 'Every 30 seconds (recommended)'],
  [60, 'Every minute'],
  [120, 'Every 2 minutes'],
];

const NEW_SSH_HOST_STORAGE_OPTIONS = [
  ['muxus', 'Muxus app data only'],
  ['openssh', 'OpenSSH config'],
] as const satisfies ReadonlyArray<readonly [NewSshHostStorage, string]>;

export function SshSection() {
  const prefs = usePrefsStore();
  const interval = prefs.sshKeepaliveIntervalSeconds;
  // Keep hand-edited and newer-version values visible in the selector.
  const keepaliveOptions = SSH_KEEPALIVE_OPTIONS.some(([seconds]) => seconds === interval)
    ? SSH_KEEPALIVE_OPTIONS
    : [...SSH_KEEPALIVE_OPTIONS, [interval, `Every ${interval} seconds (custom)`] as const];

  return (
    <SettingsPage
      title="SSH"
      description="Where new hosts are saved, what a new session reports, how connections stay up and come back, X11 forwarding, and which program opens ssh:// links."
    >
      <SettingsGroup title="New hosts">
        <SettingRow
          label="Save new SSH hosts in"
          description="The host editor starts with this choice, and each new host can still pick the other. OpenSSH config also works with ssh in any terminal."
          control={
            <RowSelect<NewSshHostStorage>
              id="settings-new-ssh-host-storage"
              label="Save new SSH hosts in"
              value={prefs.newSshHostStorage}
              onChange={(newSshHostStorage) => prefs.set({ newSshHostStorage })}
              options={NEW_SSH_HOST_STORAGE_OPTIONS}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title="Connecting">
        <SettingRow
          label="Show a summary when an SSH session connects"
          labelFor="settings-ssh-session-summary"
          description="Prints the route, server, login method and encryption above the remote shell, and whether compression, the SFTP browser, X11 and agent forwarding are active."
          control={<PreferenceSwitch id="settings-ssh-session-summary" prefs={prefs} name="sshSessionSummary" />}
        />
        <SettingRow
          label="SSH keepalive interval"
          description="Keeps idle SSH connections alive through firewalls and NAT. A host's ServerAliveInterval takes precedence; changes apply on reconnect."
          control={
            <RowSelect<number>
              id="settings-ssh-keepalive"
              label="SSH keepalive interval"
              width={290}
              value={prefs.sshKeepaliveIntervalSeconds}
              onChange={(sshKeepaliveIntervalSeconds) => prefs.set({ sshKeepaliveIntervalSeconds })}
              options={keepaliveOptions}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title="Staying connected">
        <SettingRow
          label="Automatically reconnect remote sessions"
          labelFor="settings-auto-reconnect"
          description="Restoring a workspace dials its SSH, Telnet, serial and remote desktop tabs, and a dropped connection redials a few times before waiting for a key press. Off: remote tabs wait until asked."
          control={<PreferenceSwitch id="settings-auto-reconnect" prefs={prefs} name="autoReconnectRemote" />}
        />
      </SettingsGroup>
      <X11Settings />
      <LinkHandlerSettings />
    </SettingsPage>
  );
}
