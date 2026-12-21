import type {
  ExternalPasswordRef,
  FolderSettingsResponse,
  HostUpsertRequest,
  OpenSshMetadataPatch,
  PasswordManagersResponse,
  SavedHostProfilesResponse,
  SavedManagementRequest,
  SavedScriptsResponse,
  SessionHistoryStorageStatus,
  SessionLogFileStatus,
  SharedSessionSourcesResponse,
  SshConfigResponse,
  SshHostEntry,
  TunnelRecord,
  TunnelsResponse,
  WorkspaceRecord,
  WorkspaceSummary,
} from '@muxus/shared';
import {
  MAX_JUMP_FALLBACKS,
  MAX_JUMP_HOPS,
  PASSWORD_MANAGER_KINDS,
  TERMINAL_BACKSPACE_KEYS,
  TERMINAL_ENTER_KEYS,
} from '@muxus/shared';
import { apiFetch } from './api/http.js';
import { isAntiIdle } from './anti-idle.js';
import { isLoginSequence } from './login-sequence.js';
import { mergeImportedLocalShellProfiles } from './local-shell-profile.js';
import {
  hostTerminalInputModes,
  terminalInputModesPatch,
  type TerminalInputModes,
} from './terminal/input-modes.js';
import { isPastePromptWait } from './terminal/paste-prompt.js';
import { usePrefsStore } from './state/prefs.js';
import { announceWorkspaceCatalogChange, openWorkspaceIds } from './workspace-sync.js';
import {
  type PortableHostMetadata,
  type PortableConnections,
  type PortableFolderSettings,
  type PortableSharedSessionSource,
  type PortableWorkspace,
  type PortableScript,
  type PortableManagementRequest,
  type PortablePasswordManager,
  type TransferDocument,
  type TransferConflictStrategy,
  type RestoreSelection,
  type RestoreResult,
  portableSharedSessionSource,
  isRecord,
  nonEmptyString,
} from './transfer-format.js';
import { sanitizePreferences } from './transfer-preferences.js';

const JSON_HEADERS = { 'content-type': 'application/json' };

function restoreAction(
  exists: boolean,
  conflicts: TransferConflictStrategy,
  result: RestoreResult,
): 'added' | 'updated' | undefined {
  if (!exists) return 'added';
  if (conflicts === 'replace') return 'updated';
  result.skipped++;
  return undefined;
}

function writeJson<T = unknown>(path: string, value: unknown, method: 'PUT' | 'POST' | 'PATCH' = 'PUT') {
  return apiFetch<T>(path, { method, headers: JSON_HEADERS, body: JSON.stringify(value) });
}

export async function restoreTransferDocument(
  document: TransferDocument,
  selection: RestoreSelection,
  conflicts: TransferConflictStrategy,
): Promise<RestoreResult> {
  const result: RestoreResult = { added: 0, updated: 0, skipped: 0 };
  if (selection.connections) {
    // First, so the hosts and folders restored after them find their manager.
    await restorePasswordManagers(document.data.passwordManagers ?? [], conflicts, result);
    await restoreConnections(document.data, conflicts, result);
    await restoreFolderSettings(document.data.folderSettings ?? [], conflicts, result);
    await restoreSharedSessionSources(document.data.sharedSessionSources ?? [], conflicts, result);
  }

  if (selection.tunnels) {
    const current = await apiFetch<TunnelsResponse>('/api/tunnels');
    const currentIds = new Set(current.tunnels.map((tunnel) => tunnel.id));
    const writes = document.data.tunnels.flatMap((tunnel) => {
      const action = restoreAction(currentIds.has(tunnel.id), conflicts, result);
      if (!action) return [];
      result[action]++;
      return [writeJson('/api/tunnels', portableTunnelInput(tunnel))];
    });
    await Promise.all(writes);
  }

  if (selection.logging) {
    const [storage, logFiles] = await Promise.all([
      apiFetch<SessionHistoryStorageStatus>('/api/session-history/storage'),
      apiFetch<SessionLogFileStatus>('/api/session-history/log-files'),
    ]);
    const { logFileSettings } = document.data;
    await Promise.all([
      ...document.data.loggingPolicies.map(({ profileKey, policy }) =>
        writeJson(`/api/session-history/policy?profileKey=${encodeURIComponent(profileKey)}`, policy),
      ),
      writeJson('/api/session-history/storage', {
        ...document.data.historySettings,
        storageLocation: storage.settings.storageLocation,
      }),
      logFileSettings && writeJson('/api/session-history/log-files', {
        ...logFileSettings,
        directory: logFiles.settings.directory,
      }),
    ]);
    result.updated += document.data.loggingPolicies.length + (logFileSettings ? 2 : 1);
  }

  if (selection.library) {
    await restoreScripts(document.data.scripts ?? [], conflicts, result);
    await restoreManagementRequests(document.data.managementRequests ?? [], conflicts, result);
  }

  if (selection.workspaces) {
    await restoreWorkspaces(document.data.workspaces ?? [], conflicts, result);
  }

  if (selection.preferences) {
    const patch = sanitizePreferences(document.data.preferences);
    usePrefsStore.getState().set(patch);
    result.updated++;
  }

  return result;
}

/** Restore a reviewed third-party connection set through the same conflict-safe path as backups. */
export async function restoreImportedConnections(
  data: PortableConnections,
  conflicts: TransferConflictStrategy,
): Promise<RestoreResult> {
  const result: RestoreResult = { added: 0, updated: 0, skipped: 0 };
  await restoreConnections(data, conflicts, result);
  if (data.localShellProfiles?.length) {
    const { localShellProfiles: current, set } = usePrefsStore.getState();
    const merged = mergeImportedLocalShellProfiles(
      current,
      data.localShellProfiles,
      conflicts,
    );
    if (merged.added || merged.replaced) {
      set({ localShellProfiles: merged.profiles });
    }
    result.added += merged.added;
    result.updated += merged.replaced;
    result.skipped += merged.kept;
  }
  return result;
}

async function restoreConnections(
  data: PortableConnections,
  conflicts: TransferConflictStrategy,
  result: RestoreResult,
): Promise<void> {
  const [sshConfig, savedResponse] = await Promise.all([
    apiFetch<SshConfigResponse>('/api/ssh/config'),
    apiFetch<SavedHostProfilesResponse>('/api/profiles'),
  ]);
  const sshByAlias = new Map<string, SshHostEntry>();
  for (const host of sshConfig.hosts) {
    for (const alias of host.aliases) sshByAlias.set(alias, host);
  }
  const savedIds = new Set(savedResponse.profiles.map((profile) => profile.id));

  // OpenSSH config edits intentionally stay sequential: every request
  // atomically rewrites a config file, so parallel edits could race.
  for (const host of data.sshHosts) {
    const existing = sshByAlias.get(host.alias);
    const action = restoreAction(!!existing, conflicts, result);
    if (!action) continue;
    const request: HostUpsertRequest = {
      aliases: host.aliases,
      description: host.description,
      options: host.options,
      ...(existing
        ? { previousAlias: existing.alias, file: existing.file }
        : {}),
    };
    await writeJson('/api/ssh/config/hosts', request, 'POST');
    if (host.metadata) {
      await writeJson(
        `/api/ssh/config/hosts/${encodeURIComponent(host.alias)}/metadata`,
        metadataPatch(host.metadata),
        'PATCH',
      );
    }
    result[action]++;
  }

  for (const profile of data.savedHosts) {
    const exists = savedIds.has(profile.id);
    const action = restoreAction(exists, conflicts, result);
    if (!action) continue;
    const { id, name, profile: settings, metadata } = profile;
    await writeJson('/api/profiles', { id, name, profile: settings });
    await writeJson(`/api/profiles/${encodeURIComponent(id)}/metadata`, metadataPatch(metadata), 'PATCH');
    result[action]++;
  }

  if (conflicts === 'replace' && data.hostOrder.length > 0) {
    await writeJson('/api/hosts/order', { hosts: data.hostOrder });
  }
}

async function restoreFolderSettings(
  entries: readonly PortableFolderSettings[],
  conflicts: TransferConflictStrategy,
  result: RestoreResult,
): Promise<void> {
  if (entries.length === 0) return;
  const current = await apiFetch<FolderSettingsResponse>('/api/folders/settings');
  const existingPaths = new Set(current.folders.map((folder) => folder.path.toLowerCase()));
  for (const entry of entries) {
    const exists = existingPaths.has(entry.path.toLowerCase());
    const action = restoreAction(exists, conflicts, result);
    if (!action) continue;
    await writeJson('/api/folders/settings', {
      path: entry.path,
      auth: entry.auth,
      // A sequence that does not check out is dropped, not the whole folder.
      ...(isLoginSequence(entry.loginSequence) ? { loginSequence: entry.loginSequence } : {}),
    });
    result[action]++;
  }
}

/**
 * Links come back under their own ID: the hosts restored next to them carry
 * IDs derived from it, so the next check takes those hosts over instead of
 * adding a second copy of each.
 */
async function restoreSharedSessionSources(
  entries: readonly PortableSharedSessionSource[],
  conflicts: TransferConflictStrategy,
  result: RestoreResult,
): Promise<void> {
  if (entries.length === 0) return;
  const current = await apiFetch<SharedSessionSourcesResponse>('/api/shared-sessions');
  const existingIds = new Set(current.sources.map((source) => source.id));
  for (const entry of entries) {
    const exists = existingIds.has(entry.id);
    const action = restoreAction(exists, conflicts, result);
    if (!action) continue;
    try {
      await writeJson('/api/shared-sessions', portableSharedSessionSource(entry));
    } catch {
      // A link this computer cannot use, such as a file path of another
      // system, is left out rather than failing the restore. Its hosts are
      // restored like any others.
      result.skipped++;
      continue;
    }
    result[action]++;
  }
}

function metadataPatch(metadata: PortableHostMetadata): OpenSshMetadataPatch {
  return {
    displayName: metadata.displayName ?? null,
    group: metadata.group ?? null,
    color: metadata.color ?? null,
    icon: metadata.icon ?? null,
    terminalScheme: metadata.terminalScheme ?? null,
    terminalFontColor: metadata.terminalFontColor ?? null,
    terminalBackgroundColor: metadata.terminalBackgroundColor ?? null,
    keywordHighlights: metadata.keywordHighlights ?? null,
    commandButtonGroup: metadata.commandButtonGroup ?? null,
    pasteLineDelayMs: metadata.pasteLineDelayMs ?? null,
    pasteCharDelayMs: metadata.pasteCharDelayMs ?? null,
    // Off for a backup without one; a setting that does not check out is dropped, not the host.
    pastePromptWait: isPastePromptWait(metadata.pastePromptWait) ? metadata.pastePromptWait : null,
    antiIdle: isAntiIdle(metadata.antiIdle) ? metadata.antiIdle : null,
    ...terminalInputModesPatch(restoredInputModes(metadata)),
    disableSftp: metadata.disableSftp ?? false,
    consoleCompatibility: metadata.consoleCompatibility ?? false,
    systemOpenSsh: metadata.systemOpenSsh ?? false,
    discoverEnvironments: typeof metadata.discoverEnvironments === 'boolean' ? metadata.discoverEnvironments : null,
    sourceControl: typeof metadata.sourceControl === 'boolean' ? metadata.sourceControl : null,
    loginSequence: isLoginSequence(metadata.loginSequence) ? metadata.loginSequence : null,
    proxyJumpFallbacks: isJumpRoutes(metadata.proxyJumpFallbacks) ? metadata.proxyJumpFallbacks : null,
    // A backup from before these links were kept, and a session imported from
    // another client, say nothing about one: the host keeps the link it has.
    ...(metadata.passwordRef === null || isPasswordRef(metadata.passwordRef)
      ? { passwordRef: metadata.passwordRef }
      : {}),
  };
}

function isPasswordRef(value: unknown): value is ExternalPasswordRef {
  return (
    isRecord(value) &&
    nonEmptyString(value.sourceId) &&
    value.sourceId.length <= 200 &&
    nonEmptyString(value.entryId) &&
    value.entryId.length <= 2_000 &&
    typeof value.title === 'string' &&
    value.title.length <= 500 &&
    (value.username === undefined ||
      (typeof value.username === 'string' && value.username.length <= 500))
  );
}

/** Fallback jump routes from a backup: a list of non-empty lists of host names. */
function isJumpRoutes(value: unknown): value is string[][] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_JUMP_FALLBACKS &&
    value.every(
      (route) =>
        Array.isArray(route) &&
        route.length > 0 &&
        route.length <= MAX_JUMP_HOPS &&
        route.every((hop) => typeof hop === 'string' && hop.trim().length > 0 && hop.length <= 500),
    )
  );
}

/** A backup without keys or echo, or with values this release does not know, keeps xterm.js's. */
function restoredInputModes(metadata: PortableHostMetadata): TerminalInputModes {
  return hostTerminalInputModes({
    backspaceKey: TERMINAL_BACKSPACE_KEYS.find((key) => key === metadata.backspaceKey),
    enterKey: TERMINAL_ENTER_KEYS.find((key) => key === metadata.enterKey),
    implicitCr: metadata.implicitCr === true,
    localEcho: metadata.localEcho === true,
  });
}

/**
 * A connected password manager comes back under its own ID, which is what a
 * host or folder linked to one of its entries refers to. One this build does
 * not know, or cannot take, is left out rather than failing the restore.
 */
async function restorePasswordManagers(
  entries: readonly PortablePasswordManager[],
  conflicts: TransferConflictStrategy,
  result: RestoreResult,
): Promise<void> {
  if (entries.length === 0) return;
  const current = await apiFetch<PasswordManagersResponse>('/api/password-managers');
  const existingIds = new Set(current.sources.map((source) => source.id));
  for (const { id, kind, name, config } of entries) {
    const exists = existingIds.has(id);
    const action = restoreAction(exists, conflicts, result);
    if (!action) continue;
    if (!(PASSWORD_MANAGER_KINDS as readonly string[]).includes(kind)) {
      result.skipped++;
      continue;
    }
    try {
      if (exists) await writeJson(`/api/password-managers/${encodeURIComponent(id)}`, { kind, name, config });
      else await writeJson('/api/password-managers', { id, kind, name, config }, 'POST');
    } catch {
      result.skipped++;
      continue;
    }
    result[action]++;
  }
}

async function restoreScripts(
  entries: readonly PortableScript[],
  conflicts: TransferConflictStrategy,
  result: RestoreResult,
): Promise<void> {
  if (entries.length === 0) return;
  const current = await apiFetch<SavedScriptsResponse>('/api/scripts');
  const existingIds = new Set(current.scripts.map((script) => script.id));
  for (const { id, name, body } of entries) {
    const exists = existingIds.has(id);
    const action = restoreAction(exists, conflicts, result);
    if (!action) continue;
    await writeJson('/api/scripts', { id, name, body });
    result[action]++;
  }
}

async function restoreManagementRequests(
  entries: readonly PortableManagementRequest[],
  conflicts: TransferConflictStrategy,
  result: RestoreResult,
): Promise<void> {
  if (entries.length === 0) return;
  const current = await apiFetch<{ requests: SavedManagementRequest[] }>(
    '/api/management/requests/all',
  );
  const existingIds = new Set(current.requests.map((request) => request.id));
  for (const { id, protocol, profileId, name, request } of entries) {
    const exists = existingIds.has(id);
    const action = restoreAction(exists, conflicts, result);
    if (!action) continue;
    await writeJson('/api/management/requests', { id, protocol, ...(profileId ? { profileId } : {}), name, request });
    result[action]++;
  }
}

/**
 * A workspace that is open in a window is left as it is, whatever was chosen
 * for conflicts: that window saves its own tabs and panes over the stored
 * layout, and putting the restored layout into the window would close the
 * sessions in it. One the server does not take, such as a layout from a
 * release with other tab kinds, is left out rather than failing the restore.
 */
async function restoreWorkspaces(
  entries: readonly PortableWorkspace[],
  conflicts: TransferConflictStrategy,
  result: RestoreResult,
): Promise<void> {
  if (entries.length === 0) return;
  const [{ workspaces: current }, open] = await Promise.all([
    apiFetch<{ workspaces: WorkspaceSummary[] }>('/api/workspaces'),
    openWorkspaceIds(),
  ]);
  const existingIds = new Set(current.map((workspace) => workspace.id));
  const present = new Set(existingIds);
  let changed = false;
  for (const { id, name, layout, multiExecGroups, isLocked } of entries) {
    const exists = existingIds.has(id);
    const action = restoreAction(exists, open.has(id) ? 'keep' : conflicts, result);
    if (!action) continue;
    const route = `/api/workspaces/${encodeURIComponent(id)}`;
    try {
      const saved = await writeJson<WorkspaceRecord>('/api/workspaces', {
        id,
        name,
        layout,
        multiExecGroups,
        ...(exists ? { overwriteLocked: true } : { createIfMissing: true }),
      });
      // Saving over a workspace keeps the name it has; a rename is its own request.
      if (saved.name !== name) await writeJson(route, { name }, 'PATCH');
      if (saved.isLocked !== isLocked) await writeJson(route, { isLocked }, 'PATCH');
    } catch {
      result.skipped++;
      continue;
    }
    present.add(id);
    changed = true;
    result[action]++;
  }

  // The workspace that opens at startup follows the file, unless this
  // computer has its own choice and existing items are being kept.
  const startup = entries.find((entry) => entry.isStartup && present.has(entry.id));
  const currentStartup = current.find((workspace) => workspace.isStartup);
  if (
    startup &&
    startup.id !== currentStartup?.id &&
    (conflicts === 'replace' || !currentStartup)
  ) {
    await writeJson('/api/workspaces/startup', { id: startup.id });
    changed = true;
  }
  if (changed) announceWorkspaceCatalogChange();
}

function portableTunnelInput(tunnel: TunnelRecord): Omit<TunnelRecord, 'createdAt' | 'updatedAt'> {
  const { createdAt: _createdAt, updatedAt: _updatedAt, ...input } = tunnel;
  return input;
}
