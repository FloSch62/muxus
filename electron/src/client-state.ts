import { readFileSync } from 'node:fs';

type ClientState = Record<string, string>;
const PREFS = 'muxus-prefs';

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function readClientState(file: string): ClientState {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (isRecord(parsed)) {
      return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    }
  } catch {
    // A new profile has no state file yet.
  }
  return {};
}

function preferences(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    if (isRecord(parsed) && isRecord(parsed.state)) return { ...parsed, state: parsed.state };
  } catch {
    // Ignore unreadable preferences without replacing them.
  }
  return undefined;
}

/**
 * Host records travel with the development database. Folder icons and colour
 * bars live in the renderer's preferences instead. Bring across just those
 * styles, keeping the development profile's own choices and schema version.
 */
export function withInstalledFolderStyles(development: ClientState, installed: ClientState): ClientState {
  const source = installed[PREFS] && preferences(installed[PREFS])?.state.sidebarFolderStyles;
  if (!isRecord(source)) return development;
  const local = development[PREFS] === undefined ? { state: {} } : preferences(development[PREFS]);
  if (!local) return development;
  const styles = local.state.sidebarFolderStyles ?? {};
  if (!isRecord(styles)) return development;

  const additions: Record<string, { color?: string; icon?: string }> = {};
  for (const [key, style] of Object.entries(source)) {
    if (!key.startsWith('folder:') || Object.hasOwn(styles, key) || !isRecord(style)) continue;
    const color = typeof style.color === 'string' && /^#[\da-f]{6}$/i.test(style.color) ? style.color : undefined;
    const icon = typeof style.icon === 'string' && /^[a-z-]+$/.test(style.icon) ? style.icon : undefined;
    if (color || icon) additions[key] = { color, icon };
  }
  if (Object.keys(additions).length === 0) return development;
  local.state.sidebarFolderStyles = { ...styles, ...additions };
  return { ...development, [PREFS]: JSON.stringify(local) };
}
