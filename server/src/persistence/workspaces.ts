import type { DatabaseSync } from 'node:sqlite';
import { nanoid } from 'nanoid';
import type { WorkspaceMultiExecGroup } from '@muxus/shared';
import {
  type WorkspaceRecord,
  type WorkspaceInput,
  type WorkspaceSummary,
  WorkspaceLockedError,
  type TerminalSnapshotRecord,
} from './records.js';
import { type SqlRow, requireNonEmpty, transaction, isoTimestamp, optionalTimestamp } from './sql.js';
import { assertSecretFree } from './profile-values.js';

const WORKSPACE_SELECT = `
  SELECT id, name, layout_json, multi_exec_groups_json, is_locked, is_startup,
         created_at, updated_at, last_opened_at
  FROM workspaces
`;

export class Workspaces {
  constructor(private readonly db: DatabaseSync) {}

  save(input: WorkspaceInput, overwriteLocked: boolean): WorkspaceRecord {
    requireNonEmpty(input.name, 'name');
    assertSecretFree(input.layout, 'workspace.layout');
    assertSecretFree(input.multiExecGroups, 'workspace.multiExecGroups');
    if (input.id && !overwriteLocked) {
      const existing = this.db
        .prepare('SELECT is_locked FROM workspaces WHERE id = ?')
        .get(input.id);
      if (existing && Number(existing.is_locked) === 1) {
        throw new WorkspaceLockedError(input.id);
      }
    }
    const id = input.id ?? nanoid();
    const layout = JSON.stringify(input.layout);
    const groups = JSON.stringify(input.multiExecGroups ?? []);
    if (layout === undefined) throw new Error('workspace.layout must be JSON-serializable');
    this.db
      .prepare(`
        INSERT INTO workspaces(id, name, layout_json, multi_exec_groups_json)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          layout_json = excluded.layout_json,
          multi_exec_groups_json = excluded.multi_exec_groups_json,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(id, input.name.trim(), layout, groups);
    return this.get(id)!;
  }

  saveWithDefaultName(input: Pick<WorkspaceInput, 'layout' | 'multiExecGroups'>): WorkspaceRecord {
    return transaction(this.db, () => {
      const names = new Set(
        this.db
          .prepare('SELECT name FROM workspaces')
          .all()
          .map((row) => String(row.name).trim().toLocaleLowerCase()),
      );
      let number = 1;
      while (names.has(`workspace ${number}`)) number++;
      return this.save({ ...input, name: `Workspace ${number}` }, false);
    });
  }

  get(id: string): WorkspaceRecord | undefined {
    const row = this.db.prepare(`${WORKSPACE_SELECT} WHERE id = ?`).get(id);
    return row ? workspaceFromRow(row) : undefined;
  }

  latest(): WorkspaceRecord | undefined {
    const row = this.db
      .prepare(`
        ${WORKSPACE_SELECT}
        ORDER BY COALESCE(last_opened_at, updated_at) DESC, name COLLATE NOCASE
        LIMIT 1
      `)
      .get();
    return row ? workspaceFromRow(row) : undefined;
  }

  startup(): WorkspaceRecord | undefined {
    const row = this.db
      .prepare(`
        ${WORKSPACE_SELECT}
        WHERE is_startup = 1
        LIMIT 1
      `)
      .get();
    return row ? workspaceFromRow(row) : undefined;
  }

  listSummaries(): WorkspaceSummary[] {
    return this.db
      .prepare(`
        SELECT id, name, is_locked, is_startup, created_at, updated_at, last_opened_at
        FROM workspaces
        ORDER BY COALESCE(last_opened_at, updated_at) DESC, name COLLATE NOCASE
      `)
      .all()
      .map(workspaceSummaryFromRow);
  }

  list(): WorkspaceRecord[] {
    return this.db
      .prepare(`
        ${WORKSPACE_SELECT}
        ORDER BY COALESCE(last_opened_at, updated_at) DESC, name COLLATE NOCASE
      `)
      .all()
      .map(workspaceFromRow);
  }

  rename(id: string, name: string): WorkspaceRecord | undefined {
    requireNonEmpty(name, 'name');
    const updated = this.db
      .prepare(`
        UPDATE workspaces
        SET name = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `)
      .run(name.trim(), id).changes > 0;
    return updated ? this.get(id) : undefined;
  }

  setLocked(id: string, isLocked: boolean): WorkspaceRecord | undefined {
    const updated = this.db
      .prepare(`
        UPDATE workspaces
        SET is_locked = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `)
      .run(isLocked ? 1 : 0, id).changes > 0;
    return updated ? this.get(id) : undefined;
  }

  open(id: string): WorkspaceRecord | undefined {
    const opened = this.db
      .prepare(`
        UPDATE workspaces
        SET last_opened_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `)
      .run(id).changes > 0;
    return opened ? this.get(id) : undefined;
  }

  setStartup(id: string | null): WorkspaceRecord | undefined {
    if (id !== null && !this.get(id)) return undefined;
    transaction(this.db, () => {
      this.db.prepare('UPDATE workspaces SET is_startup = 0 WHERE is_startup = 1').run();
      if (id !== null) {
        this.db.prepare('UPDATE workspaces SET is_startup = 1 WHERE id = ?').run(id);
      }
    });
    return id === null ? undefined : this.get(id);
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM workspaces WHERE id = ?').run(id).changes > 0;
  }

  saveSnapshot(tabId: string, data: string, formatVersion: number): void {
    requireNonEmpty(tabId, 'tabId');
    this.db
      .prepare(`
        INSERT INTO terminal_snapshots(tab_id, data, format_version, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(tab_id) DO UPDATE SET
          data = excluded.data,
          format_version = excluded.format_version,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(tabId, data, formatVersion);
  }

  snapshot(tabId: string): TerminalSnapshotRecord | undefined {
    const row = this.db
      .prepare(
        'SELECT tab_id, data, format_version, updated_at FROM terminal_snapshots WHERE tab_id = ?',
      )
      .get(tabId);
    if (!row) return undefined;
    return {
      tabId: String(row.tab_id),
      data: String(row.data),
      formatVersion: Number(row.format_version),
      updatedAt: isoTimestamp(row.updated_at),
    };
  }

  /**
   * Drop snapshots for tabs no stored workspace references. Recent rows are
   * spared: a fresh tab's snapshot can land before its first layout autosave.
   */
  pruneSnapshots(graceSeconds: number): number {
    const referenced = new Set<string>();
    const stale = this.db
      .prepare(`SELECT tab_id FROM terminal_snapshots WHERE updated_at <= datetime('now', ?)`)
      .all(`-${graceSeconds} seconds`);
    if (stale.length === 0) return 0;
    for (const row of this.db.prepare('SELECT layout_json FROM workspaces').iterate()) {
      const layout = JSON.parse(String(row.layout_json)) as { root?: unknown } | null;
      collectLayoutTabIds(layout?.root, referenced);
    }
    const remove = this.db.prepare('DELETE FROM terminal_snapshots WHERE tab_id = ?');
    let pruned = 0;
    for (const row of stale) {
      const tabId = String(row.tab_id);
      if (referenced.has(tabId)) continue;
      remove.run(tabId);
      pruned++;
    }
    return pruned;
  }
}

/** Walk a stored layout tree defensively — its shape is `unknown` in the DB. */
function collectLayoutTabIds(node: unknown, into: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  const record = node as { type?: unknown; children?: unknown; tabs?: unknown };
  if (record.type === 'split' && Array.isArray(record.children)) {
    for (const child of record.children) collectLayoutTabIds(child, into);
    return;
  }
  if (!Array.isArray(record.tabs)) return;
  for (const tab of record.tabs) {
    if (tab && typeof tab === 'object' && typeof (tab as { id?: unknown }).id === 'string') {
      into.add((tab as { id: string }).id);
    }
  }
}

function workspaceSummaryFromRow(row: SqlRow): WorkspaceSummary {
  return {
    id: String(row.id),
    name: String(row.name),
    isLocked: Number(row.is_locked) === 1,
    isStartup: Number(row.is_startup) === 1,
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at),
    lastOpenedAt: optionalTimestamp(row.last_opened_at),
  };
}

function workspaceFromRow(row: SqlRow): WorkspaceRecord {
  return {
    ...workspaceSummaryFromRow(row),
    layout: JSON.parse(String(row.layout_json)),
    multiExecGroups: JSON.parse(String(row.multi_exec_groups_json)) as WorkspaceMultiExecGroup[],
  };
}
