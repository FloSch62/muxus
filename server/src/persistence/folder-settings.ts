import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { nanoid } from 'nanoid';
import type { FolderAuthSettings, LoginSequence } from '@muxus/shared';
import {
  folderPathKey,
  folderPathSegments,
  isDescendantFolderPath,
  normalizeFolderPath,
  renameFolderPathUnder,
} from '../util/folder-paths.js';
import type { FolderSettingsRow } from './records.js';
import { type SqlRow, requireNonEmpty, transaction, isoTimestamp } from './sql.js';
import { assertSecretFree, loginSequenceFromJson } from './profile-values.js';

export class FolderSettings {
  private readonly folderSettingsByKey: StatementSync;

  constructor(private readonly db: DatabaseSync) {
    // Prepared once: the host list looks up every folder of every host.
    this.folderSettingsByKey = this.db.prepare('SELECT * FROM folder_settings WHERE path_key = ?');
  }

  list(): FolderSettingsRow[] {
    return this.db
      .prepare('SELECT * FROM folder_settings ORDER BY path_key')
      .all()
      .map(folderSettingsFromRow);
  }

  /** Exact-path lookup; `path` may be any capitalization of the folder. */
  forPath(path: string): FolderSettingsRow | undefined {
    const key = folderPathKey(path);
    if (!key) return undefined;
    const row = this.folderSettingsByKey.get(key);
    return row ? folderSettingsFromRow(row) : undefined;
  }

  upsert(path: string, auth: FolderAuthSettings): FolderSettingsRow {
    const normalized = normalizeFolderPath(path);
    requireNonEmpty(normalized, 'path');
    assertSecretFree(auth, 'folder.auth');
    const key = folderPathKey(normalized);
    this.db
      .prepare(`
        INSERT INTO folder_settings(id, path_key, path, auth_json)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(path_key) DO UPDATE SET
          path = excluded.path,
          auth_json = excluded.auth_json,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(nanoid(), key, normalized, JSON.stringify(auth));
    return this.forPath(normalized)!;
  }

  /** Set or clear (null) a folder's login sequence; the row must exist. */
  setLoginSequence(id: string, sequence: LoginSequence | null): void {
    if (sequence) assertSecretFree(sequence, 'folder.loginSequence');
    this.db
      .prepare(`
        UPDATE folder_settings
        SET login_sequence_json = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `)
      .run(sequence ? JSON.stringify(sequence) : null, id);
  }

  /** Remove one settings row only — descendants keep their own settings. */
  removeRow(id: string): void {
    this.db.prepare('DELETE FROM folder_settings WHERE id = ?').run(id);
  }

  /**
   * Carry settings across a folder rename or move: the folder itself and every
   * descendant follow the path rewrite. When a destination path already has a
   * row (a merge), the destination keeps its settings and the source row is
   * dropped — the dropped rows are returned so callers can clean up their
   * vault passwords.
   */
  move(from: string, to: string): { moved: number; dropped: FolderSettingsRow[] } {
    const source = normalizeFolderPath(from);
    const target = normalizeFolderPath(to);
    requireNonEmpty(source, 'from');
    requireNonEmpty(target, 'to');
    if (source === target) return { moved: 0, dropped: [] };
    return this.rewriteFolders((path) => renameFolderPathUnder(path, source, target));
  }

  /**
   * Delete a folder's settings the way deleting the folder treats its hosts:
   * the folder's own row is removed and descendant rows are promoted one level
   * up (colliding promotions are dropped in favor of the existing row).
   * Returns every removed row so callers can delete the vault passwords.
   */
  delete(path: string): { removed: FolderSettingsRow[] } {
    const target = normalizeFolderPath(path);
    requireNonEmpty(target, 'path');
    const segments = folderPathSegments(target);
    const parent = segments.slice(0, -1);
    const { dropped } = this.rewriteFolders((path) => {
      if (!isDescendantFolderPath(path, target)) return undefined;
      return [...parent, ...folderPathSegments(path).slice(segments.length)].join('/');
    }, target);
    return { removed: dropped };
  }

  private rewriteFolders(
    rename: (path: string) => string | undefined,
    removePath?: string,
  ): { moved: number; dropped: FolderSettingsRow[] } {
    return transaction(this.db, () => {
      const dropped: FolderSettingsRow[] = [];
      let moved = 0;
      const own = removePath && this.forPath(removePath);
      if (own) {
        this.removeRow(own.id);
        dropped.push(own);
      }
      const update = this.db.prepare(`
        UPDATE folder_settings
        SET path_key = ?, path = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `);
      const remove = this.db.prepare('DELETE FROM folder_settings WHERE id = ?');
      const occupied = this.db.prepare('SELECT id FROM folder_settings WHERE path_key = ?');
      for (const row of this.list()) {
        const next = rename(row.path);
        if (next === undefined) continue;
        const nextKey = folderPathKey(next);
        const existing = occupied.get(nextKey);
        if (existing && String(existing.id) !== row.id) {
          remove.run(row.id);
          dropped.push(row);
          continue;
        }
        update.run(nextKey, next, row.id);
        moved++;
      }
      return { moved, dropped };
    });
  }
}

function folderSettingsFromRow(row: SqlRow): FolderSettingsRow {
  return {
    id: String(row.id),
    path: String(row.path),
    pathKey: String(row.path_key),
    auth: JSON.parse(String(row.auth_json)) as FolderAuthSettings,
    loginSequence: loginSequenceFromJson(row.login_sequence_json),
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at),
  };
}
