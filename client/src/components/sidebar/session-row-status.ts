import type { RexProgramStatus } from '@muxus/shared';
import { rexMostUrgent, rexStatusHint } from '../../rex-sessions.js';
import type { HostSessionRow } from '../../sidebar-sessions.js';
import type { TabProgramStatus } from '../../state/program-status.js';
import { summarizeProgramStatus } from '../../terminal/program-status.js';

export interface SessionStatus {
  icon:
    | 'terminal'
    | 'connecting'
    | 'offline'
    | 'unlinked'
    | 'clock'
    | 'working'
    | 'permission'
    | 'question'
    | 'auth'
    | 'waiting'
    | 'done'
    | 'failed';
  label?: string;
  hint?: string;
  color?: 'warning' | 'info' | 'success' | 'error';
  progress?: number;
}

const OPEN: SessionStatus = { icon: 'terminal' };
const DETACHED: SessionStatus = { icon: 'unlinked', hint: 'Detached' };

function programStatus(report: RexProgramStatus): SessionStatus | undefined {
  const hint = rexStatusHint(report);
  switch (report.state) {
    case 'blocked':
      switch (report.kind) {
        case 'permission':
          return { icon: 'permission', color: 'warning', label: 'Needs approval', hint };
        case 'question':
          return { icon: 'question', color: 'warning', label: 'Needs input', hint };
        case 'auth':
          return { icon: 'auth', color: 'warning', label: 'Sign in', hint };
        default:
          return { icon: 'waiting', color: 'warning', label: 'Waiting for you', hint };
      }
    case 'working': {
      const progress = report.progress;
      const label = progress === undefined ? 'Working' : `Working ${Math.round(progress)}%`;
      return { icon: 'working', color: 'info', label, progress, hint };
    }
    case 'done':
      return { icon: 'done', color: 'success', label: 'Done', hint };
    case 'error':
      return { icon: 'failed', color: 'error', label: 'Failed', hint };
    default:
      return undefined;
  }
}

/** A terminal can report directly even when its tmux server doesn't retain program status. */
function tabReport(tab: TabProgramStatus | undefined): RexProgramStatus | undefined {
  const record = tab && summarizeProgramStatus(tab.records, tab.unseen);
  return record && { ...record, message: record.msg };
}

/** Expanded groups leave the status to each terminal. Folded groups show the most urgent report. */
export function sessionRowStatus(
  row: HostSessionRow,
  expanded: boolean,
  byTab: Readonly<Record<string, TabProgramStatus>>,
): SessionStatus | undefined {
  if (row.kind === 'tab') {
    switch (row.status) {
      case 'connecting':
        return { icon: 'connecting', color: 'warning', label: 'Connecting…' };
      case 'interrupted':
        return { icon: 'unlinked', color: 'warning', label: 'Interrupted', hint: row.failure };
      case 'closed':
        return { icon: 'offline', label: 'Disconnected', hint: row.failure };
      case 'connected': {
        const report = tabReport(byTab[row.tabId]);
        return (report && programStatus(report)) ?? OPEN;
      }
    }
  }

  if (row.kind === 'rex-session' && expanded) return undefined;
  if (!row.live) return { icon: 'clock', label: 'Last seen' };

  const detached = row.kind === 'rex-session' ? !row.tabIds.length : !row.tabId;
  let report: RexProgramStatus | undefined;
  if (row.kind === 'rex-terminal') {
    report = row.terminal.status ?? (row.tabId ? tabReport(byTab[row.tabId]) : undefined);
  } else {
    // A tab report must not override its pane's server report when folding.
    const extra = row.fallbackTabIds.map((id) => ({ status: tabReport(byTab[id]) }));
    report = rexMostUrgent(extra.length ? [...row.terminals, ...extra] : row.terminals);
  }
  const status = report && programStatus(report);
  if (status) return status;
  if (detached) return DETACHED;
  return row.kind === 'rex-session' && row.terminals.length > 1 ? undefined : OPEN;
}
