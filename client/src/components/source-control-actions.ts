import { useCallback, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import type { GitRepository, SourceControlAction } from '@muxus/shared';
import { runSourceControlAction } from '../api/source-control.js';
import { actionFailure, actionProgress, actionSuccess, type SourceControlScope } from '../source-control.js';
import { showToast } from '../state/toast.js';

export interface ActionFailure {
  title: string;
  /** What git said. */
  output: string;
}

/**
 * What the view is doing to each repository, by `<scope key>|<root>`: kept
 * outside the panel, so a push started before the sidebar showed something
 * else still reports how it went, and a half-written commit message is
 * still there when the view comes back.
 */
interface ActivityState {
  /** What each repository's slow actions say while they run, in the order they started. */
  running: Record<string, string[]>;
  failures: Record<string, ActionFailure>;
  messages: Record<string, string>;
  setMessage: (key: string, message: string) => void;
  dismiss: (key: string) => void;
}

export const useSourceControlActivity = create<ActivityState>()((set) => ({
  running: {},
  failures: {},
  messages: {},
  setMessage: (key, message) =>
    set((state) => ({ messages: { ...state.messages, [key]: message } })),
  dismiss: (key) =>
    set((state) => {
      const { [key]: _gone, ...failures } = state.failures;
      return { failures };
    }),
}));

function started(key: string, label: string): void {
  useSourceControlActivity.setState((state) => ({
    running: { ...state.running, [key]: [...(state.running[key] ?? []), label] },
  }));
}

function finished(key: string, label: string): void {
  useSourceControlActivity.setState((state) => {
    const labels = [...(state.running[key] ?? [])];
    const at = labels.indexOf(label);
    if (at >= 0) labels.splice(at, 1);
    const { [key]: _gone, ...rest } = state.running;
    return { running: labels.length > 0 ? { ...rest, [key]: labels } : rest };
  });
}

function failed(key: string, failure: ActionFailure | undefined): void {
  useSourceControlActivity.setState((state) => {
    const { [key]: _gone, ...rest } = state.failures;
    return { failures: failure ? { ...rest, [key]: failure } : rest };
  });
}

export function repositoryKey(scope: Pick<SourceControlScope, 'key'>, root: string): string {
  return `${scope.key}|${root}`;
}

/**
 * Runs an action on one of the scope's repositories. The answer carries the
 * folders as they are after it, which replaces the view's reading at once;
 * a failure stays under the repository with what git said.
 */
export function useRunSourceControlAction(): (
  scope: SourceControlScope,
  repo: Pick<GitRepository, 'root' | 'head'>,
  action: SourceControlAction,
) => Promise<boolean> {
  const queryClient = useQueryClient();
  return useCallback(
    async (scope, repo, action) => {
      const key = repositoryKey(scope, repo.root);
      const progress = actionProgress(action) ?? '';
      started(key, progress);
      failed(key, undefined);
      try {
        const result = await runSourceControlAction(scope.target, repo.root, action, scope.folders);
        const statusKey = ['source-control', scope.key, scope.folders];
        // A reading that set out before the action would land after it with the old state.
        await queryClient.cancelQueries({ queryKey: ['source-control', scope.key] });
        // Other sessions on the host may show the same repository: read again when next shown.
        void queryClient.invalidateQueries({ queryKey: ['source-control', scope.key], refetchType: 'none' });
        if (result.status) queryClient.setQueryData(statusKey, result.status);
        else void queryClient.invalidateQueries({ queryKey: statusKey });
        // Open comparisons of the index or the working tree now show something else.
        void queryClient.invalidateQueries({ queryKey: ['source-control-file', scope.target, repo.root] });
        if (!result.ok) {
          failed(key, { title: actionFailure(action), output: result.output });
          return false;
        }
        const said = actionSuccess(action, repo.head.branch);
        if (said) showToast('success', said);
        return true;
      } catch (error) {
        failed(key, {
          title: actionFailure(action),
          output: error instanceof Error ? error.message : String(error),
        });
        return false;
      } finally {
        finished(key, progress);
      }
    },
    [queryClient],
  );
}

/** An entry of the view's context menus. */
export interface PanelMenuItem {
  label: string;
  icon?: ReactNode;
  run: () => void;
  disabled?: boolean;
  /** A line above it, setting it apart from the entries before. */
  divider?: boolean;
  /** Throws something away. */
  danger?: boolean;
}
