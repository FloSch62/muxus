export function search(db, input) {
  const limit = Math.max(1, Math.min(100, Number(input.limit) || 50));
  const args = [];
  const filters = [];
  let withSql = '';
  let joinSql = '';
  let selectSnippet = 'NULL AS snippet';
  const expression = ftsExpression(input.query);
  if (expression) {
    withSql = `
      WITH event_matches AS (
        SELECT chunks.session_id, MIN(chunks.id) AS match_id, COUNT(*) AS match_count
        FROM transcript_chunks_fts
        JOIN transcript_chunks AS chunks ON chunks.id = transcript_chunks_fts.rowid
        WHERE transcript_chunks_fts MATCH ?
        GROUP BY chunks.session_id
      )
    `;
    args.push(expression);
    joinSql = `
      LEFT JOIN event_matches ON event_matches.session_id = logs.id
    `;
    // snippet() centers the excerpt on the matched tokens; char(1)/char(2)
    // delimit the highlight so the client never parses transcript text as markup.
    // Placeholders bind in textual order: CTE match, snippet match, then filters.
    selectSnippet = `(
      SELECT snippet(transcript_chunks_fts, 0, char(1), char(2), '…', 16)
      FROM transcript_chunks_fts
      WHERE transcript_chunks_fts.rowid = event_matches.match_id
        AND transcript_chunks_fts MATCH ?
    ) AS snippet, event_matches.match_count AS match_count`;
    args.push(expression);
    const metadata = `%${escapeLike(input.query.trim())}%`;
    filters.push(`(
      event_matches.session_id IS NOT NULL
      OR logs.title LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR logs.label LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR logs.host LIKE ? ESCAPE '\\' COLLATE NOCASE
    )`);
    args.push(metadata, metadata, metadata);
  }
  if (input.profileKey) {
    filters.push('logs.profile_key = ?');
    args.push(input.profileKey);
  }
  if (input.host) {
    filters.push(`logs.host LIKE ? ESCAPE '\\' COLLATE NOCASE`);
    args.push(`%${escapeLike(input.host)}%`);
  }
  if (input.kind) {
    filters.push('logs.kind = ?');
    args.push(input.kind);
  }
  if (input.startedAfter) {
    filters.push('logs.started_at >= ?');
    args.push(input.startedAfter);
  }
  if (input.startedBefore) {
    filters.push('logs.started_at <= ?');
    args.push(input.startedBefore);
  }
  const cursor = decodeCursor(input.cursor);
  if (cursor) {
    filters.push('(logs.started_at < ? OR (logs.started_at = ? AND logs.id < ?))');
    args.push(cursor.startedAt, cursor.startedAt, cursor.id);
  }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const rows = db.prepare(`
    ${withSql}
    SELECT logs.*, ${selectSnippet}, (
      SELECT COUNT(*) FROM session_parts AS parts WHERE parts.session_id = logs.id
    ) AS retained_part_count
    FROM session_logs AS logs
    ${joinSql}
    ${where}
    ORDER BY logs.started_at DESC, logs.id DESC
    LIMIT ?
  `).all(...args, limit + 1);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page.at(-1);
  return {
    sessions: page.map(summaryFromRow),
    nextCursor:
      hasMore && last
        ? encodeCursor(String(last.started_at), String(last.id))
        : undefined,
  };
}

export function detail(db, { id, eventLimit, matchQuery }) {
  const row = db.prepare(`
    SELECT logs.*, NULL AS snippet, (
      SELECT COUNT(*) FROM session_parts AS parts WHERE parts.session_id = logs.id
    ) AS retained_part_count
    FROM session_logs AS logs WHERE logs.id = ?
  `).get(id);
  if (!row) return undefined;
  const limited = eventLimit !== undefined;
  const totalChunks = limited
    ? Number(db.prepare('SELECT COUNT(*) AS total FROM transcript_chunks WHERE session_id = ?').get(id).total)
    : undefined;
  const rows = transcriptWindow(db, id, matchQuery, eventLimit, totalChunks);
  return {
    ...summaryFromRow(row),
    events: rows.map((event) => ({
      sequence: Number(event.first_sequence),
      recordedAt: String(event.recorded_at),
      elapsedMs: Number(event.elapsed_ms),
      direction: String(event.direction),
      text: String(event.normalized_text),
      ...(event.line_timestamps ? { lineTimestamps: JSON.parse(event.line_timestamps) } : {}),
    })),
    eventsTruncated: limited && rows.length < totalChunks,
  };
}

const TRANSCRIPT_SELECT = `
  SELECT first_sequence, recorded_at, elapsed_ms, direction, normalized_text, line_timestamps
  FROM transcript_chunks WHERE session_id = ?`;

function transcriptWindow(db, id, query, limit, totalChunks) {
  if (limit === undefined) {
    return db.prepare(`${TRANSCRIPT_SELECT} ORDER BY first_sequence`).all(id);
  }
  const start = matchWindowStart(db, id, query, limit, totalChunks);
  if (start !== undefined) {
    return db.prepare(`
      ${TRANSCRIPT_SELECT} AND first_sequence >= ? ORDER BY first_sequence LIMIT ?
    `).all(id, start, limit);
  }
  return db.prepare(`
    SELECT * FROM (${TRANSCRIPT_SELECT} ORDER BY first_sequence DESC LIMIT ?) ORDER BY first_sequence
  `).all(id, limit);
}

/** Leading context retained before the first match when anchoring a preview. */
const MATCH_CONTEXT_CHUNKS = 50;

/**
 * When a preview is opened from a search hit, anchor the limited event window
 * on the first matching chunk (with some leading context) instead of the
 * newest events, so the match is actually visible in the preview.
 * Returns the first_sequence to start from, or undefined to keep the
 * default newest-events window.
 */
function matchWindowStart(db, sessionId, matchQuery, eventLimit, totalChunks) {
  if (!eventLimit || totalChunks <= eventLimit) return undefined;
  const expression = ftsExpression(matchQuery);
  if (!expression) return undefined;
  const match = db.prepare(`
    SELECT MIN(chunks.first_sequence) AS seq
    FROM transcript_chunks_fts
    JOIN transcript_chunks AS chunks ON chunks.id = transcript_chunks_fts.rowid
    WHERE transcript_chunks_fts MATCH ? AND chunks.session_id = ?
  `).get(expression, sessionId);
  if (match?.seq === null || match?.seq === undefined) return undefined;
  const matchSeq = Number(match.seq);
  const newestWindow = db.prepare(`
    SELECT MIN(first_sequence) AS seq FROM (
      SELECT first_sequence FROM transcript_chunks
      WHERE session_id = ? ORDER BY first_sequence DESC LIMIT ?
    )
  `).get(sessionId, eventLimit);
  if (newestWindow?.seq !== null && matchSeq >= Number(newestWindow?.seq)) {
    return undefined;
  }
  // Context is capped at half the window so the match itself always fits.
  const contextRows = Math.min(MATCH_CONTEXT_CHUNKS, Math.floor(eventLimit / 2));
  if (contextRows < 1) return matchSeq;
  const context = db.prepare(`
    SELECT first_sequence FROM transcript_chunks
    WHERE session_id = ? AND first_sequence < ?
    ORDER BY first_sequence DESC LIMIT 1 OFFSET ?
  `).get(sessionId, matchSeq, contextRows - 1);
  return context ? Number(context.first_sequence) : 0;
}

function summaryFromRow(row) {
  return {
    id: String(row.id),
    profileKey: String(row.profile_key),
    title: String(row.title),
    label: row.label ? String(row.label) : undefined,
    kind: String(row.kind),
    host: String(row.host),
    startedAt: String(row.started_at),
    endedAt: row.ended_at ? String(row.ended_at) : undefined,
    status: String(row.status),
    paused: Number(row.paused) === 1,
    captureInput: Number(row.capture_input) === 1,
    pinned: Number(row.pinned) === 1,
    eventCount: Number(row.event_count),
    rawBytes: Number(row.raw_bytes),
    normalizedBytes: Number(row.normalized_bytes),
    partCount: Number(row.retained_part_count ?? 0),
    snippet: row.snippet ? String(row.snippet) : undefined,
    matchCount: row.match_count ? Number(row.match_count) : undefined,
  };
}

function ftsExpression(value) {
  // Tokens without letters or digits tokenize to nothing in unicode61 and
  // would silently turn the whole AND-query into "match nothing".
  const tokens = value
    ?.trim()
    .split(/\s+/)
    .filter((token) => /[\p{L}\p{N}]/u.test(token));
  if (!tokens?.length) return undefined;
  return tokens
    .map((token, index) => {
      const phrase = `"${token.replaceAll('"', '""')}"`;
      // The final token is treated as a prefix so partially typed commands
      // and IPs ("192.168.7") already surface their sessions. Single-character
      // prefixes expand to a large slice of the token dictionary and cost
      // whole-corpus scans on a full database, so they match exactly instead.
      return index === tokens.length - 1 && token.length > 1 ? `${phrase}*` : phrase;
    })
    .join(' AND ');
}

function escapeLike(value) {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

function encodeCursor(startedAt, id) {
  return Buffer.from(JSON.stringify([startedAt, id]), 'utf8').toString('base64url');
}

function decodeCursor(value) {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    return Array.isArray(parsed) &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
      ? { startedAt: parsed[0], id: parsed[1] }
      : undefined;
  } catch {
    return undefined;
  }
}
