import { useCallback } from 'react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import type { SavedHostProfile, SessionProfile, SshHostEntry } from '@muxus/shared';
import { useUpdateHostProfileMetadata } from '../api/profiles.js';
import { useSavedHostProfiles, useSshConfig } from '../api/queries.js';
import { useUpdateSshMetadata } from '../api/ssh-config.js';
import {
  editableManagedHostForProfile,
  managedHostDisplayName,
  managedHostKey,
  type SavedManagedHost,
} from '../managed-hosts.js';
import type { SourceControlHost, SourceControlHostRecord } from '../source-control.js';
import { usePrefsStore } from '../state/prefs.js';

function recordOf(host: SavedManagedHost): SourceControlHostRecord {
  return host.kind === 'ssh' ? { kind: 'ssh', alias: host.entry.alias } : { kind: 'profile', id: host.entry.id };
}

function overrideOf(host: SavedManagedHost): boolean | undefined {
  return host.entry.metadata?.sourceControl;
}

/**
 * The SSH host a session is connected to, with its own source control choice
 * when the sidebar keeps it. An address typed has no record and no choice.
 */
export function sourceControlHostFor(
  profile: SessionProfile,
  sshHosts: readonly SshHostEntry[],
  savedProfiles: readonly SavedHostProfile[],
): SourceControlHost | undefined {
  if (profile.kind !== 'ssh') return undefined;
  const managed = editableManagedHostForProfile(profile, sshHosts, savedProfiles);
  if (!managed) return undefined;
  const override = overrideOf(managed);
  return {
    key: managedHostKey(managed),
    label: managedHostDisplayName(managed),
    ...(override !== undefined ? { override } : {}),
    record: recordOf(managed),
  };
}

/** Set a sidebar host's own choice; null follows Settings again. */
export function useSetHostSourceControl(): (record: SourceControlHostRecord, value: boolean | null) => void {
  const { mutate: updateSsh } = useUpdateSshMetadata();
  const { mutate: updateProfile } = useUpdateHostProfileMetadata();
  return useCallback(
    (record, value) => {
      if (record.kind === 'ssh') updateSsh({ alias: record.alias, patch: { sourceControl: value } });
      else updateProfile({ id: record.id, patch: { sourceControl: value } });
    },
    [updateSsh, updateProfile],
  );
}

interface OffHost {
  key: string;
  label: string;
  turnOn: () => void;
}

/**
 * Every host git is never run on: sidebar hosts set to off, in their editor
 * or from the view, and addresses typed that were turned off in the view.
 */
export function SourceControlOffHosts({ disabled }: { disabled?: boolean }) {
  const { data: config } = useSshConfig();
  const { data: saved } = useSavedHostProfiles();
  const offList = usePrefsStore((state) => state.sourceControlOffHosts);
  const setPrefs = usePrefsStore((state) => state.set);
  const setHostSourceControl = useSetHostSourceControl();

  const managed: SavedManagedHost[] = [
    ...(config?.hosts ?? []).map((entry) => ({ kind: 'ssh', entry }) as const),
    ...(saved?.profiles ?? [])
      .filter((entry) => entry.profile.kind === 'ssh')
      .map((entry) => ({ kind: 'profile', entry }) as const),
  ];
  const hosts: OffHost[] = [
    ...managed
      .filter((host) => overrideOf(host) === false)
      .map((host) => ({
        key: managedHostKey(host),
        label: managedHostDisplayName(host),
        turnOn: () => setHostSourceControl(recordOf(host), null),
      })),
    ...offList.map((host) => ({
      key: host.key,
      label: host.label,
      turnOn: () => setPrefs({ sourceControlOffHosts: offList.filter((other) => other.key !== host.key) }),
    })),
  ];

  if (hosts.length === 0) {
    return (
      <Typography variant="body2" color="textSecondary">
        None
      </Typography>
    );
  }
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
      {hosts.map((host) => (
        <Chip
          key={host.key}
          size="small"
          label={host.label}
          disabled={disabled}
          onDelete={host.turnOn}
        />
      ))}
    </Box>
  );
}
