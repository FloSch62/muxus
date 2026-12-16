import { wslDistributionOf, type WslDistribution } from '@muxus/shared';
import type { TransferConflictStrategy } from './data-transfer.js';
import type { LocalShellProfileConfig } from './state/prefs.js';

const MAX_LOCAL_SHELL_ARGUMENTS = 64;

export function newLocalShellProfileId(count: number): string {
  return `local-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${count}`}`;
}
const MAX_LOCAL_SHELL_ARGUMENT_LENGTH = 4096;

/** Preserve blank rows while the controlled arguments field is being edited. */
export function parseLocalShellArgumentText(value: string): string[] {
  return value
    .split(/\r?\n/, MAX_LOCAL_SHELL_ARGUMENTS)
    .map((argument) => argument.slice(0, MAX_LOCAL_SHELL_ARGUMENT_LENGTH));
}

/** Empty editor rows describe layout, not arguments passed to the executable. */
export function localShellLaunchArguments(
  arguments_: readonly string[],
): string[] | undefined {
  const compact = arguments_.filter((argument) => argument.length > 0);
  return compact.length ? compact : undefined;
}

/** Launch settings for an installed WSL distribution. `--cd ~` starts in the
 * Linux home directory, as Windows Terminal does, rather than the Windows one. */
export function wslShellProfile(
  distribution: WslDistribution,
): LocalShellProfileConfig {
  return {
    id: `wsl:${distribution.name}`,
    name: distribution.name,
    shell: 'wsl.exe',
    args: ['-d', distribution.name, '--cd', '~'],
    cwd: '',
    startupCommand: '',
  };
}

/** Whether a shell launch — a saved profile or an open tab's — starts the
 * named distribution. */
export function opensWslDistribution(
  launch: { shell?: string; args?: readonly string[] },
  name: string,
): boolean {
  const executable = launch.shell?.trim().split(/[\\/]/).at(-1)?.toLowerCase();
  if (executable !== 'wsl' && executable !== 'wsl.exe') return false;
  const args = launch.args ?? [];
  const wanted = name.toLowerCase();
  return args.some(
    (argument, index) =>
      (argument === '-d' || argument === '--distribution') &&
      args[index + 1]?.toLowerCase() === wanted,
  );
}

/**
 * Installed distributions no saved profile stands for yet, ready to launch.
 * A saved profile that runs a command in one, or enters it as another user,
 * is beside the distribution's own entry, not in its place.
 */
export function wslShellProfiles(
  distributions: readonly WslDistribution[],
  saved: readonly LocalShellProfileConfig[],
): LocalShellProfileConfig[] {
  const covered = new Set(saved.flatMap((profile) => wslDistributionOf(profile)?.toLowerCase() ?? []));
  return distributions.filter(({ name }) => !covered.has(name.toLowerCase())).map(wslShellProfile);
}

/** Imported SecureCRT local-shell sessions become reusable saved profiles. */
export function mergeImportedLocalShellProfiles(
  current: readonly LocalShellProfileConfig[],
  imported: readonly LocalShellProfileConfig[],
  conflicts: TransferConflictStrategy,
): {
  profiles: LocalShellProfileConfig[];
  added: number;
  replaced: number;
  kept: number;
} {
  const profiles = [...current];
  const indexById = new Map(profiles.map((profile, index) => [profile.id, index]));
  const result = { added: 0, replaced: 0, kept: 0 };

  for (const profile of imported) {
    const index = indexById.get(profile.id);
    if (index === undefined) {
      profiles.push(profile);
      indexById.set(profile.id, profiles.length - 1);
      result.added++;
      continue;
    }
    if (conflicts === 'keep') {
      result.kept++;
      continue;
    }
    profiles[index] = profile;
    result.replaced++;
  }

  return { profiles, ...result };
}
