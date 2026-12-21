import type {
  FolderAuthSettings,
  FolderSettingsResponse,
  HostBlockOptions,
  PasswordManagersResponse,
  SavedHostProfile,
  SavedHostProfilesResponse,
  SavedManagementRequest,
  SavedScriptsResponse,
  SessionHistoryStorageStatus,
  SessionLogFileStatus,
  SessionLoggingPolicy,
  SharedSessionSourcesResponse,
  SshConfigResponse,
  SshHostEntry,
  TunnelRecord,
  TunnelsResponse,
  WorkspaceRecord,
  WorkspaceSummary,
} from '@muxus/shared';
import { savedHostAlgorithmOptions } from '@muxus/shared';
import { apiFetch } from './api/http.js';
import { fetchHostPreview } from './api/ssh-config.js';
import { savedProfileFolderDefaults } from './folder-defaults.js';
import { saveTextFile } from './save-file.js';
import { openSshJumpHops } from './saved-hosts.js';
import {
  BACKUP_FORMAT,
  TRANSFER_VERSION,
  type PortableHostMetadata,
  type PortableSshHost,
  type PortableSavedHost,
  type PortableConnections,
  type MuxusBackupV2,
  type TransferDocument,
  type DataSummary,
  portableSharedSessionSource,
} from './transfer-format.js';
import { backupPreferences } from './transfer-preferences.js';

export {
  BACKUP_FORMAT,
  TRANSFER_VERSION,
  MAX_TRANSFER_FILE_BYTES,
  type PortableHostMetadata,
  type PortableSshHost,
  type PortableSavedHost,
  type PortableConnections,
  type BackupLoggingPolicy,
  type PortableFolderSettings,
  type PortableSharedSessionSource,
  type PortableHistorySettings,
  type PortableLogFileSettings,
  type PortableWorkspace,
  type PortableScript,
  type PortableManagementRequest,
  type PortablePasswordManager,
  type MuxusBackupData,
  type MuxusBackupV1,
  type MuxusBackupV2,
  type TransferDocument,
  type TransferConflictStrategy,
  type RestoreSelection,
  type RestoreResult,
  type DataSummary,
  parseTransferDocument,
} from './transfer-format.js';
export {
  PREFERENCE_KEYS,
  type BackupPreferences,
  sanitizePreferences,
} from './transfer-preferences.js';
export {
  restoreTransferDocument,
  restoreImportedConnections,
} from './transfer-restore.js';

interface BaseSnapshot {
  sshConfig: SshConfigResponse;
  savedHosts: SavedHostProfile[];
  tunnels: TunnelRecord[];
}

/**
 * Read the lightweight counts shown in Settings without downloading the
 * per-profile logging policies.
 */
export async function fetchDataSummary(): Promise<DataSummary> {
  const { sshConfig, savedHosts, tunnels } = await fetchBaseSnapshot();
  return { connections: sshConfig.hosts.length + savedHosts.length, tunnels: tunnels.length };
}

export async function createBackupDocument(
  appVersion?: string,
): Promise<MuxusBackupV2> {
  const snapshot = await fetchBaseSnapshot();
  const profileKeys = [
    '*',
    'local',
    ...snapshot.sshConfig.hosts.map((host) => `ssh:${host.alias}`),
    ...snapshot.savedHosts.map((profile) => `profile:${profile.id}`),
  ];
  const [
    policies,
    storage,
    logFiles,
    folderSettings,
    sharedSessions,
    passwordManagers,
    workspaces,
    scripts,
    managementRequests,
  ] = await Promise.all([
    Promise.all(
      profileKeys.map((profileKey) =>
        apiFetch<SessionLoggingPolicy>(
          `/api/session-history/policy?profileKey=${encodeURIComponent(profileKey)}`,
        ),
      ),
    ),
    apiFetch<SessionHistoryStorageStatus>('/api/session-history/storage'),
    apiFetch<SessionLogFileStatus>('/api/session-history/log-files'),
    apiFetch<FolderSettingsResponse>('/api/folders/settings'),
    apiFetch<SharedSessionSourcesResponse>('/api/shared-sessions'),
    apiFetch<PasswordManagersResponse>('/api/password-managers'),
    fetchWorkspaces(),
    apiFetch<SavedScriptsResponse>('/api/scripts'),
    apiFetch<{ requests: SavedManagementRequest[] }>('/api/management/requests/all'),
  ]);
  const { storageLocation: _storageLocation, ...historySettings } =
    storage.settings;
  const { directory: _directory, ...logFileSettings } = logFiles.settings;
  return {
    format: BACKUP_FORMAT,
    version: TRANSFER_VERSION,
    createdAt: new Date().toISOString(),
    appVersion,
    data: {
      ...portableConnections(snapshot.sshConfig.hosts, snapshot.savedHosts),
      preferences: backupPreferences(),
      tunnels: snapshot.tunnels,
      loggingPolicies: policies
        .filter((policy) => policy.overridden)
        .map(({ profileKey, enabled, captureInput, maxPartBytes, maxParts, logToFile }) => ({
          profileKey,
          policy: { enabled, captureInput, maxPartBytes, maxParts, logToFile },
        })),
      historySettings,
      logFileSettings,
      folderSettings: folderSettings.folders
        .filter((folder) => Object.keys(folder.auth).length > 0 || folder.loginSequence)
        .map(({ path, auth, loginSequence }) => ({
          path,
          auth,
          ...(loginSequence ? { loginSequence } : {}),
        })),
      sharedSessionSources: sharedSessions.sources.map(portableSharedSessionSource),
      passwordManagers: passwordManagers.sources.map(({ id, kind, name, config }) => ({
        id,
        kind,
        name,
        config,
      })),
      workspaces: workspaces.map(
        ({ id, name, layout, multiExecGroups, isLocked, isStartup }) => ({
          id,
          name,
          layout,
          multiExecGroups,
          isLocked,
          isStartup,
        }),
      ),
      scripts: scripts.scripts.map(({ id, name, body }) => ({ id, name, body })),
      managementRequests: managementRequests.requests.map(
        ({ id, protocol, profileId, name, request }) => ({
          id,
          protocol,
          ...(profileId ? { profileId } : {}),
          name,
          request,
        }),
      ),
    },
  };
}

/** The list has no layouts, so each workspace is read in full. */
async function fetchWorkspaces(): Promise<WorkspaceRecord[]> {
  const { workspaces } = await apiFetch<{ workspaces: WorkspaceSummary[] }>('/api/workspaces');
  return Promise.all(
    workspaces.map(({ id }) =>
      apiFetch<WorkspaceRecord>(`/api/workspaces/${encodeURIComponent(id)}`),
    ),
  );
}

export async function createOpenSshExport(): Promise<string> {
  const [{ hosts }, saved, folderSettings] = await Promise.all([
    apiFetch<SshConfigResponse>('/api/ssh/config'),
    apiFetch<SavedHostProfilesResponse>('/api/profiles'),
    apiFetch<FolderSettingsResponse>('/api/folders/settings'),
  ]);
  const usedAliases = new Set(hosts.flatMap((host) => host.aliases));
  // Allocate every alias first: a saved host can jump through one exported
  // after it, and its ProxyJump must name that host's block.
  const exportedAliases = new Map<string, string>();
  for (const profile of saved.profiles) {
    if (profile.profile.kind !== 'ssh') continue;
    const base = openSshExportAlias(profile.name, profile.profile.target);
    let alias = base;
    let suffix = 2;
    while (usedAliases.has(alias)) alias = `${base}-${suffix++}`;
    usedAliases.add(alias);
    exportedAliases.set(profile.id, alias);
  }
  const nativeSshHosts = saved.profiles.flatMap((profile) => {
    const alias = exportedAliases.get(profile.id);
    if (alias === undefined) return [];
    const inherited = savedProfileFolderDefaults(
      profile.metadata.group,
      folderSettings.folders,
    );
    const options = portableSavedSshOptions(profile, inherited.auth);
    const proxyJump = openSshJumpHops(options.proxyJump ?? [], saved.profiles, (id) =>
      exportedAliases.get(id),
    );
    return [
      {
        aliases: [alias],
        description: inherited.hasPassword
          ? 'Exported from Muxus app data. Shared folder password omitted.'
          : 'Exported from Muxus app data.',
        options: { ...options, proxyJump: proxyJump.length ? proxyJump : undefined },
      },
    ];
  });
  const blocks = await Promise.all(
    [
      ...hosts.map((host) => ({
        aliases: host.aliases,
        description: host.description,
        options: portableSshOptions(host),
      })),
      ...nativeSshHosts,
    ].map((host) =>
      fetchHostPreview({
        aliases: host.aliases,
        description: host.description,
        options: host.options,
      }),
    ),
  );
  const generatedAt = new Date().toISOString();
  return [
    '# OpenSSH connection export from Muxus',
    `# Generated ${generatedAt}`,
    '# Private key files are referenced by path and are not embedded.',
    '',
    ...blocks.map((block) => block.trim()),
    '',
  ].join('\n\n');
}

function portableSavedSshOptions(
  profile: SavedHostProfile,
  inherited: FolderAuthSettings,
): HostBlockOptions {
  if (profile.profile.kind !== 'ssh') return {};
  const saved = profile.profile;
  const algorithms = savedHostAlgorithmOptions(saved);
  return {
    hostname: saved.target,
    user: saved.user ?? inherited.user,
    port: saved.port ?? inherited.port,
    identityFiles: saved.identityFiles ?? inherited.identityFiles,
    certificateFiles: saved.certificateFiles,
    identitiesOnly: saved.identitiesOnly ?? inherited.identitiesOnly,
    identityAgent: saved.identityAgent ?? inherited.identityAgent,
    forwardAgent: saved.forwardAgent ?? inherited.forwardAgent,
    forwardX11: saved.forwardX11,
    proxyJump: saved.proxyJump,
    proxyCommand: saved.proxyCommand,
    forwards: saved.forwards,
    passwordOnly: saved.passwordOnly,
    remoteCommand: saved.remoteCommand,
    requestTty: saved.requestTty,
    strictHostKeyChecking: saved.strictHostKeyChecking,
    extras: algorithms.length ? algorithms : undefined,
  };
}

function openSshExportAlias(name: string, target: string): string {
  return (
    name
      .trim()
      .replace(/[\s#*?!]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 240) ||
    target
      .trim()
      .replace(/[\s#*?!]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 240) ||
    'muxus-host'
  );
}

export function saveTransferDocument(
  document: TransferDocument,
  filename: string,
): void {
  saveTextFile(
    filename,
    `${JSON.stringify(document, null, 2)}\n`,
    'application/json',
  );
}

export function datedTransferFilename(): string {
  const date = new Date().toISOString().slice(0, 10);
  return `muxus-backup-${date}.muxus`;
}

function fetchBaseSnapshot(): Promise<BaseSnapshot> {
  return Promise.all([
    apiFetch<SshConfigResponse>('/api/ssh/config'),
    apiFetch<SavedHostProfilesResponse>('/api/profiles'),
    apiFetch<TunnelsResponse>('/api/tunnels'),
  ]).then(([sshConfig, saved, tunnels]) => ({
    sshConfig,
    savedHosts: saved.profiles,
    tunnels: tunnels.tunnels,
  }));
}

function portableConnections(
  sshHosts: readonly SshHostEntry[],
  savedHosts: readonly SavedHostProfile[],
): PortableConnections {
  const ssh = sshHosts.map(
    (host): PortableSshHost => ({
      alias: host.alias,
      aliases: host.aliases,
      description: host.description,
      // Materialize inherited Host * / Include values so the exported
      // connection behaves the same on a machine with a different config.
      options: portableSshOptions(host),
      metadata: host.metadata
        ? portableMetadata(host.metadata, host.metadata.displayName)
        : undefined,
    }),
  );
  const saved = savedHosts.map(
    (profile): PortableSavedHost => ({
      id: profile.id,
      name: profile.name,
      profile: profile.profile,
      metadata: portableMetadata(profile.metadata),
    }),
  );
  const ordered = [
    ...ssh.map((host) => ({
      ref: { kind: 'ssh' as const, alias: host.alias },
      name: host.metadata?.displayName ?? host.alias,
      order: host.metadata?.sortOrder,
    })),
    ...saved.map((host) => ({
      ref: { kind: 'profile' as const, id: host.id },
      name: host.name,
      order: host.metadata.sortOrder,
    })),
  ].sort(
    (a, b) =>
      (a.order ?? Number.MAX_SAFE_INTEGER) -
        (b.order ?? Number.MAX_SAFE_INTEGER) ||
      a.name.localeCompare(b.name),
  );
  return {
    sshHosts: ssh,
    savedHosts: saved,
    hostOrder: ordered.map(({ ref }) => ref),
  };
}

function portableMetadata(
  metadata: SavedHostProfile['metadata'],
  displayName?: string,
): PortableHostMetadata {
  return {
    displayName,
    group: metadata.group,
    color: metadata.color,
    icon: metadata.icon,
    terminalScheme: metadata.terminalScheme,
    terminalFontColor: metadata.terminalFontColor,
    terminalBackgroundColor: metadata.terminalBackgroundColor,
    keywordHighlights: metadata.keywordHighlights,
    commandButtonGroup: metadata.commandButtonGroup,
    pasteLineDelayMs: metadata.pasteLineDelayMs,
    pasteCharDelayMs: metadata.pasteCharDelayMs,
    pastePromptWait: metadata.pastePromptWait,
    antiIdle: metadata.antiIdle,
    backspaceKey: metadata.backspaceKey,
    enterKey: metadata.enterKey,
    implicitCr: metadata.implicitCr,
    localEcho: metadata.localEcho,
    disableSftp: metadata.disableSftp,
    consoleCompatibility: metadata.consoleCompatibility,
    systemOpenSsh: metadata.systemOpenSsh,
    discoverEnvironments: metadata.discoverEnvironments,
    sourceControl: metadata.sourceControl,
    loginSequence: metadata.loginSequence,
    // Null says the host has no link, so a restore that replaces takes one away.
    passwordRef: metadata.passwordRef ?? null,
    proxyJumpFallbacks: metadata.proxyJumpFallbacks,
    sortOrder: metadata.sortOrder,
  };
}

function portableSshOptions(host: SshHostEntry): HostBlockOptions {
  const resolved = host.resolved;
  return {
    ...host.options,
    hostname: resolved.hostname,
    user: resolved.user,
    port: resolved.port,
    identityFiles:
      resolved.identityFiles.length > 0 ? resolved.identityFiles : undefined,
    certificateFiles:
      resolved.certificateFiles.length > 0
        ? resolved.certificateFiles
        : undefined,
    identitiesOnly: resolved.identitiesOnly,
    forwardAgent: resolved.forwardAgent,
    forwardX11: resolved.forwardX11,
    proxyJump: resolved.proxyJump.length > 0 ? resolved.proxyJump : undefined,
    proxyCommand: resolved.proxyCommand,
    forwards: resolved.forwards.length > 0 ? resolved.forwards : undefined,
    passwordOnly: resolved.passwordOnly,
  };
}
