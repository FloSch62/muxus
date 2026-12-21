import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { usePasswordVaultStatus } from '../api/password-vault-queries.js';
import { shouldDelayWorkspaceRestoreForVault } from '../password-vault-startup.js';
import { dropPreloadedWorkspace } from '../workspace-persistence.js';

const PasswordVaultStartupUnlock = lazy(() =>
  import('./PasswordVaultStartupUnlock.js').then((module) => ({
    default: module.PasswordVaultStartupUnlock,
  })),
);

/** Resolve the startup vault policy before persisted sessions are restored. */
export function PasswordVaultStartup({ onReady }: { onReady: () => void }) {
  const result = usePasswordVaultStatus();
  const [dismissed, setDismissed] = useState(false);
  const delayRestore = shouldDelayWorkspaceRestoreForVault({
    status: result.data,
    pending: result.isPending,
    failed: result.isError,
  });
  const ready = dismissed || !delayRestore;
  const prompting = !ready && !!result.data;

  useEffect(() => {
    if (prompting) dropPreloadedWorkspace();
    if (ready) onReady();
  }, [onReady, prompting, ready]);

  const dismiss = useCallback(() => setDismissed(true), []);
  if (!prompting) return null;
  return (
    <Suspense fallback={null}>
      <PasswordVaultStartupUnlock onDismiss={dismiss} />
    </Suspense>
  );
}
