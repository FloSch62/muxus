import type { SQLOutputValue } from 'node:sqlite';
import type {
  AntiIdle,
  ExternalPasswordRef,
  HostKeywordHighlightConfig,
  LoginSequence,
  OpenSshProfileMetadata,
  PastePromptWait,
  SavedHostProfile,
} from '@muxus/shared';
import { TERMINAL_BACKSPACE_KEYS, TERMINAL_ENTER_KEYS } from '@muxus/shared';
import type { OpenSshMetadata } from './records.js';
import { type SqlRow, optionalString, nullableString, nullableNumber, isoTimestamp, optionalTimestamp } from './sql.js';

/**
 * Reject secrets at the persistence boundary. Profiles may contain key paths
 * and credential-reference IDs, but never passwords, passphrases, tokens, or
 * private-key material.
 */
export function assertSecretFree(value: unknown, location = 'config'): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSecretFree(item, `${location}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    const words = key
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .split(/[^a-z0-9]+/i)
      .filter(Boolean)
      .map((word) => word.toLowerCase());
    const sensitive =
      words.some((word) =>
        word === 'password' ||
        word === 'passphrase' ||
        word === 'secret' ||
        word === 'token' ||
        word === 'privatekey'
      ) ||
      words.some((word, index) => word === 'private' && words[index + 1] === 'key');
    const referenceOnly =
      ['path', 'file', 'filename', 'ref', 'reference', 'id'].includes(words.at(-1) ?? '');
    // This is an authentication policy flag, not password material.
    const safePolicy = key === 'passwordOnly' && typeof child === 'boolean';
    if (sensitive && !referenceOnly && !safePolicy) {
      throw new Error(
        `${location}.${key} must not be stored in profile or workspace data; use the encrypted password vault`,
      );
    }
    assertSecretFree(child, `${location}.${key}`);
  }
}

export function metadataFromRow(row: SqlRow): OpenSshProfileMetadata {
  const metadata: OpenSshProfileMetadata = {
    profileId: String(row.id),
    sortOrder: row.sort_order === null || row.sort_order === undefined ? undefined : Number(row.sort_order),
    group: optionalString(row.group_name),
    color: optionalString(row.color),
    icon: optionalString(row.icon),
    terminalScheme: optionalString(row.terminal_scheme),
    terminalFontColor: optionalString(row.terminal_font_color),
    terminalBackgroundColor: optionalString(row.terminal_background_color),
    keywordHighlights: keywordHighlightsFromJson(row.keyword_highlights_json),
    commandButtonGroup: optionalString(row.command_button_group),
    pasteLineDelayMs: nullableNumber(row.paste_line_delay_ms) ?? undefined,
    pasteCharDelayMs: nullableNumber(row.paste_char_delay_ms) ?? undefined,
    pastePromptWait: pastePromptWaitFromJson(row.paste_prompt_wait_json),
    antiIdle: antiIdleFromJson(row.anti_idle_json),
    loginSequence: loginSequenceFromJson(row.login_sequence_json),
    passwordRef: passwordRefFromJson(row.password_ref_json),
    lastConnectedAt: optionalTimestamp(row.last_connected_at),
    connectCount: Number(row.connect_count),
  };
  if (row.ssh_alias === null) {
    metadata.sharedSourceId = optionalString(row.shared_source_id);
  } else {
    metadata.displayName = row.name === row.ssh_alias ? undefined : String(row.name);
    metadata.proxyJumpFallbacks = jumpFallbacksFromJson(row.proxy_jump_fallbacks_json);
  }
  readInputKeys(row, metadata);
  if (row.implicit_cr === 1) metadata.implicitCr = true;
  if (row.local_echo === 1) metadata.localEcho = true;
  if (row.disable_sftp === 1) metadata.disableSftp = true;
  if (row.console_compatibility === 1) metadata.consoleCompatibility = true;
  if (row.system_openssh === 1) metadata.systemOpenSsh = true;
  // A nullable flag follows the global setting until the host overrides it.
  if (row.discover_environments != null) metadata.discoverEnvironments = row.discover_environments === 1;
  if (row.source_control != null) metadata.sourceControl = row.source_control === 1;
  return metadata;
}

export function jumpFallbacksFromJson(value: SQLOutputValue | undefined): string[][] | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return undefined;
    const routes = parsed.filter(
      (route): route is string[] =>
        Array.isArray(route) &&
        route.length > 0 &&
        route.every((hop) => typeof hop === 'string' && hop.length > 0),
    );
    return routes.length > 0 ? routes : undefined;
  } catch {
    return undefined;
  }
}

export function savedHostFromRow(row: SqlRow): SavedHostProfile {
  const id = String(row.id);
  const kind = String(row.kind) as SavedHostProfile['kind'];
  const config = JSON.parse(String(row.native_config_json)) as Record<string, unknown>;
  return {
    id,
    kind,
    name: String(row.name),
    profile: { kind, ...config, profileId: id } as SavedHostProfile['profile'],
    metadata: metadataFromRow(row),
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at),
  };
}

type InputKeys = Pick<OpenSshMetadata, 'backspaceKey' | 'enterKey'>;

/** Unknown or absent values leave the terminal defaults intact. */
export function readInputKeys(row: SqlRow, target: InputKeys = {}): InputKeys {
  const backspaceKey = TERMINAL_BACKSPACE_KEYS.find((key) => key === row.backspace_key);
  const enterKey = TERMINAL_ENTER_KEYS.find((key) => key === row.enter_key);
  if (backspaceKey) target.backspaceKey = backspaceKey;
  if (enterKey) target.enterKey = enterKey;
  return target;
}

function keywordHighlightsFromJson(value: unknown): HostKeywordHighlightConfig | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed = JSON.parse(value) as Partial<HostKeywordHighlightConfig>;
    if (
      typeof parsed.inheritGlobal !== 'boolean' ||
      !Array.isArray(parsed.rules) ||
      (parsed.profileId !== undefined &&
        (typeof parsed.profileId !== 'string' ||
          !parsed.profileId ||
          parsed.profileId.length > 200))
    ) {
      return undefined;
    }
    return parsed as HostKeywordHighlightConfig;
  } catch {
    return undefined;
  }
}

/** Stored sequences were validated when written; anything unreadable counts as none set. */
export function loginSequenceFromJson(value: unknown): LoginSequence | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed = JSON.parse(value) as Partial<LoginSequence>;
    return Array.isArray(parsed.steps) ? (parsed as LoginSequence) : undefined;
  } catch {
    return undefined;
  }
}

/** Stored settings were validated when written; a field of another type uses the default. */
function pastePromptWaitFromJson(value: unknown): Partial<PastePromptWait> | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed = JSON.parse(value) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    return {
      ...(typeof parsed.promptPattern === 'string' ? { promptPattern: parsed.promptPattern } : {}),
      ...(typeof parsed.timeoutMs === 'number' ? { timeoutMs: parsed.timeoutMs } : {}),
      ...(typeof parsed.errorPattern === 'string' ? { errorPattern: parsed.errorPattern } : {}),
    };
  } catch {
    return undefined;
  }
}

/** Stored settings were validated when written; anything unreadable counts as off. */
export function antiIdleFromJson(value: unknown): AntiIdle | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed = JSON.parse(value) as Partial<AntiIdle>;
    return typeof parsed.intervalSeconds === 'number' &&
      typeof parsed.text === 'string' &&
      typeof parsed.enter === 'boolean'
      ? (parsed as AntiIdle)
      : undefined;
  } catch {
    return undefined;
  }
}

export function passwordRefFromJson(value: unknown): ExternalPasswordRef | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  try {
    const ref = JSON.parse(value) as Partial<ExternalPasswordRef>;
    return typeof ref.sourceId === 'string' && typeof ref.entryId === 'string'
      ? cleanPasswordRef(ref as ExternalPasswordRef)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Exactly the reference fields, so nothing else rides along into the database. */
export function cleanPasswordRef(ref: ExternalPasswordRef): ExternalPasswordRef {
  return {
    sourceId: ref.sourceId,
    entryId: ref.entryId,
    title: typeof ref.title === 'string' ? ref.title : '',
    ...(typeof ref.username === 'string' && ref.username ? { username: ref.username } : {}),
  };
}

/** A metadata patch's sequence as the column value: undefined keeps the current one. */
export function loginSequenceColumn(
  patch: LoginSequence | null | undefined,
  current: SQLOutputValue | undefined,
): string | null {
  if (patch === undefined) return nullableString(current);
  if (patch === null) return null;
  assertSecretFree(patch, 'loginSequence');
  return JSON.stringify(patch);
}
