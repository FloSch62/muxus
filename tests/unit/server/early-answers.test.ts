import { afterEach, describe, expect, it, vi } from 'vitest';
import { EarlyAnswers } from '../../../server/src/util/early-answers.js';

const REFUSAL = JSON.stringify({ message: 'a file already exists at the upload destination', code: 'SFTP_DESTINATION_EXISTS' });

afterEach(() => {
  vi.useRealTimers();
});

describe('answers kept for a client that could not read them', () => {
  it('hands an answer out once, under the name its request gave itself', () => {
    const answers = new EarlyAnswers();

    answers.keep('upload-1', 409, REFUSAL);

    expect(answers.take('upload-2')).toBeUndefined();
    expect(answers.take('upload-1')).toEqual({ status: 409, body: JSON.parse(REFUSAL) });
    expect(answers.take('upload-1')).toBeUndefined();
  });

  it('keeps only a refusal of a request that named itself', () => {
    const answers = new EarlyAnswers();

    answers.keep(undefined, 409, REFUSAL);
    answers.keep(['upload-1', 'upload-2'], 409, REFUSAL);
    answers.keep('../upload', 409, REFUSAL);
    answers.keep('x'.repeat(65), 409, REFUSAL);
    answers.keep('upload-3', 200, JSON.stringify({ ok: true }));
    answers.keep('upload-4', 500, Buffer.from(REFUSAL));
    answers.keep('upload-5', 500, 'not JSON');
    answers.keep('upload-6', 500, JSON.stringify({ message: 'x'.repeat(16 * 1024) }));

    for (const id of ['undefined', 'upload-1', 'upload-2', '../upload', 'x'.repeat(65), 'upload-3', 'upload-4', 'upload-5', 'upload-6']) {
      expect(answers.take(id)).toBeUndefined();
    }
  });

  it('forgets an answer nobody asked for within a minute', () => {
    vi.useFakeTimers();
    const answers = new EarlyAnswers();

    answers.keep('upload-1', 409, REFUSAL);
    vi.advanceTimersByTime(59_000);
    answers.keep('upload-2', 409, REFUSAL);
    vi.advanceTimersByTime(2_000);

    expect(answers.take('upload-1')).toBeUndefined();
    expect(answers.take('upload-2')).toBeDefined();
  });

  it('drops the oldest answers once there are too many', () => {
    const answers = new EarlyAnswers();

    for (let index = 0; index < 300; index++) answers.keep(`upload-${index}`, 409, REFUSAL);

    expect(answers.take('upload-0')).toBeUndefined();
    expect(answers.take('upload-43')).toBeUndefined();
    expect(answers.take('upload-44')).toBeDefined();
    expect(answers.take('upload-299')).toBeDefined();
  });
});
