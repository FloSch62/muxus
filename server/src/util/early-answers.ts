import type { ApiErrorBody, EarlyAnswer } from '@muxus/shared';

/** The client asks as soon as its connection fails. */
const KEEP_MS = 60_000;
/** The oldest answers go first: an upload that read its answer never asks. */
const MAX_KEPT = 256;
/** An error body is a line of JSON. */
const MAX_BODY_LENGTH = 16 * 1024;
const REQUEST_ID = /^[\w-]{1,64}$/;

/**
 * Answers sent before their request's body had arrived, by the name the
 * request gave itself. The connection is closed with such an answer, and the
 * browser's send fails. On Linux it then reads the answer that is already
 * there. On Windows the answer is lost with the connection, and the browser
 * reports only the failed send. So the answer waits here to be asked for.
 */
export class EarlyAnswers {
  private readonly kept = new Map<string, { answer: EarlyAnswer; until: number }>();

  /** Keep what was answered to the request `id`, if it named itself and was refused. */
  keep(id: unknown, status: number, payload: unknown): void {
    if (typeof id !== 'string' || !REQUEST_ID.test(id) || status < 400) return;
    if (typeof payload !== 'string' || payload.length > MAX_BODY_LENGTH) return;
    let body: ApiErrorBody;
    try {
      body = JSON.parse(payload) as ApiErrorBody;
    } catch {
      return;
    }
    const now = Date.now();
    for (const [name, { until }] of this.kept) {
      if (until <= now) this.kept.delete(name);
    }
    // Set again, a name moves to the end of the order the oldest are dropped in.
    this.kept.delete(id);
    this.kept.set(id, { answer: { status, body }, until: now + KEEP_MS });
    for (const name of this.kept.keys()) {
      if (this.kept.size <= MAX_KEPT) break;
      this.kept.delete(name);
    }
  }

  /** The answer kept for the request `id`. It is handed out once. */
  take(id: string): EarlyAnswer | undefined {
    const entry = this.kept.get(id);
    this.kept.delete(id);
    return entry && entry.until > Date.now() ? entry.answer : undefined;
  }
}
