import type {} from '../../../client/src/desktop.js';
import { describe, expect, it, vi } from 'vitest';
import type { SftpCopyRequest, SftpEntry, SftpListResponse } from '@muxus/shared';
import { ApiError } from '../../../client/src/api/http.js';
import {
  copyBetween,
  copyDirection,
  copyRefusal,
  copySummary,
  type CopyDeps,
  type CopyProgress,
  type CopySide,
} from '../../../client/src/sftp-copy.js';
import type { ConfirmOptions } from '../../../client/src/state/dialogs.js';
import { TRANSFER_CANCELLED } from '../../../client/src/transfer-progress.js';

declare global {
  interface ImportMeta {
    readonly env: { readonly DEV: boolean };
  }
}

const HERE: CopySide = { connId: 'local', label: 'this computer' };
const WEB: CopySide = { connId: 'conn-web-01', label: 'web-01' };

const dir = (name: string): SftpEntry => ({ name, type: 'dir' });
const file = (name: string, size = 10): SftpEntry => ({ name, type: 'file', size });
const at = (folder: string, entry: SftpEntry) => ({ entry, path: `${folder}/${entry.name}` });

const exists = () => new ApiError(409, 'a file already exists at the destination', {
  message: 'a file already exists at the destination',
  code: 'SFTP_DESTINATION_EXISTS',
});

/** A source whose folders hold `tree`, and a destination that records what it is sent. */
function fakeDeps(
  tree: Record<string, SftpEntry[]> = {},
  overrides: Partial<CopyDeps> = {},
): { deps: CopyDeps; made: string[]; copies: SftpCopyRequest[]; questions: ConfirmOptions[] } {
  const made: string[] = [];
  const copies: SftpCopyRequest[] = [];
  const questions: ConfirmOptions[] = [];
  const deps: CopyDeps = {
    list: async (_connId, path): Promise<SftpListResponse> => {
      const entries = tree[path];
      if (!entries) throw new ApiError(500, 'No such file');
      return { path, entries };
    },
    mkdir: async (_connId, path) => {
      made.push(path);
    },
    copy: async (_connId, request, onProgress) => {
      copies.push(request);
      onProgress({ loaded: 10, total: 10, bytesPerSecond: 5 });
    },
    confirm: async (options) => {
      questions.push(options);
      return true;
    },
    ...overrides,
  };
  return { deps, made, copies, questions };
}

function run(
  targets: Array<{ entry: SftpEntry; path: string }>,
  deps: CopyDeps,
  options: { from?: CopySide; to?: CopySide; signal?: AbortSignal; onProgress?: (progress: CopyProgress) => void } = {},
) {
  return copyBetween(options.from ?? HERE, targets, options.to ?? WEB, '/srv/site', {
    signal: options.signal ?? new AbortController().signal,
    onProgress: options.onProgress ?? (() => undefined),
    deps,
  });
}

describe('what a copy between two sides is called', () => {
  it('is an upload to a host, a download from one, and a copy otherwise', () => {
    expect(copyDirection('local', 'conn-web-01')).toBe('upload');
    expect(copyDirection('conn-web-01', 'local')).toBe('download');
    expect(copyDirection('conn-web-01', 'conn-db-01')).toBe('copy');
    expect(copyDirection('local', 'local')).toBe('copy');
  });
});

describe('copying where it cannot work', () => {
  it('is refused when both sides show the same folder', () => {
    expect(copyRefusal(HERE, [at('/home/me', file('a.txt'))], HERE, '/home/me')).toBe(
      'Both sides show the same folder.',
    );
  });

  it('is refused for a folder into itself or below itself', () => {
    const site = at('/home/me', dir('site'));
    expect(copyRefusal(HERE, [site], HERE, '/home/me/site')).toBe('site cannot be copied into itself.');
    expect(copyRefusal(HERE, [site], HERE, '/home/me/site/css')).toBe('site cannot be copied into itself.');
    expect(copyRefusal(HERE, [site], HERE, '/home/me/site-old')).toBeUndefined();
  });

  it('is never refused between two file systems', () => {
    expect(copyRefusal(HERE, [at('/home/me', file('a.txt'))], WEB, '/home/me')).toBeUndefined();
  });
});

describe('copying to the other side', () => {
  it('copies the selected files into the folder on show', async () => {
    const { deps, copies, made } = fakeDeps();

    const result = await run([at('/home/me', file('a.txt')), at('/home/me', file('b.txt'))], deps);

    expect(copies).toEqual([
      { from: { connId: 'local', path: '/home/me/a.txt' }, path: '/srv/site/a.txt' },
      { from: { connId: 'local', path: '/home/me/b.txt' }, path: '/srv/site/b.txt' },
    ]);
    expect(made).toEqual([]);
    expect(result).toEqual({ copied: 2, fileCount: 2, folders: 0, skipped: [], cancelled: false });
  });

  it('copies a folder with everything below it, parents before their children', async () => {
    const { deps, copies, made } = fakeDeps({
      '/home/me/site': [file('index.html'), dir('css'), dir('empty')],
      '/home/me/site/css': [file('main.css')],
      '/home/me/site/empty': [],
    });

    const result = await run([at('/home/me', dir('site'))], deps);

    expect(made).toEqual(['/srv/site/site', '/srv/site/site/css', '/srv/site/site/empty']);
    expect(copies.map((copy) => copy.path)).toEqual(['/srv/site/site/index.html', '/srv/site/site/css/main.css']);
    expect(result).toMatchObject({ copied: 2, fileCount: 2, folders: 3, skipped: [] });
  });

  it('leaves out links and special files found inside a folder, and says so', async () => {
    const { deps, copies } = fakeDeps({
      '/home/me/site': [file('index.html'), { name: 'current', type: 'link', target: 'dir' }, { name: 'socket', type: 'other' }],
    });

    const result = await run([at('/home/me', dir('site'))], deps);

    expect(copies).toHaveLength(1);
    expect(result.skipped).toEqual(['site/current (link)', 'site/socket (special file)']);
  });

  it('follows a selected link to what it leads to', async () => {
    const { deps, copies, made } = fakeDeps({ '/home/me/current': [file('index.html')] });

    await run(
      [
        at('/home/me', { name: 'current', type: 'link', target: 'dir' }),
        at('/home/me', { name: 'latest.log', type: 'link', target: 'file' }),
        at('/home/me', { name: 'dangling', type: 'link' }),
      ],
      deps,
    );

    expect(made).toEqual(['/srv/site/current']);
    expect(copies.map((copy) => copy.path)).toEqual(['/srv/site/latest.log', '/srv/site/current/index.html']);
  });

  it('does not copy a folder twice when a link leads back to it', async () => {
    const { deps, made } = fakeDeps(
      {},
      {
        // Both names resolve to the one folder.
        list: async () => ({ path: '/home/me/site', entries: [file('index.html')] }),
      },
    );

    const result = await run(
      [at('/home/me', dir('site')), at('/home/me', { name: 'again', type: 'link', target: 'dir' })],
      deps,
    );

    expect(made).toEqual(['/srv/site/site']);
    expect(result.skipped).toEqual(['again (link)']);
  });

  it('refuses a name that could reach outside the folder', async () => {
    const { deps, copies } = fakeDeps({ '/home/me/site': [file('../../etc/passwd'), file('..'), file('ok.txt')] });

    const result = await run([at('/home/me', dir('site'))], deps);

    expect(copies.map((copy) => copy.path)).toEqual(['/srv/site/site/ok.txt']);
    expect(result.skipped).toEqual(['site/../../etc/passwd (invalid name)', 'site/.. (invalid name)']);
  });

  it('skips unsafe Windows names in a selection and inside folders, keeping the other files', async () => {
    const { deps, made, copies } = fakeDeps({
      '/home/me/site': [dir('a\\b'), file('..\\other.txt'), file('notes:stream'), file('ok.txt')],
    });
    const targets = [at('/home/me', file('..\\notes.txt')), at('/home/me', dir('site'))];

    const result = await copyBetween(WEB, targets, { ...HERE, windows: true }, '/C:/Downloads', {
      signal: new AbortController().signal,
      onProgress: () => undefined,
      deps,
    });

    expect(made).toEqual(['/C:/Downloads/site']);
    expect(copies.map((copy) => copy.path)).toEqual(['/C:/Downloads/site/ok.txt']);
    expect(result.skipped).toEqual([
      '..\\notes.txt (invalid name)',
      'site/a\\b (invalid name)',
      'site/..\\other.txt (invalid name)',
      'site/notes:stream (invalid name)',
    ]);
  });

  it('keeps literal backslashes and colons when copying to a Unix folder', async () => {
    const { deps, copies } = fakeDeps();
    const target = at('/home/me', file('a\\b:c'));

    await run([target], deps, { from: WEB, to: HERE });
    await run([target], deps, { from: WEB, to: { connId: 'other', label: 'other' } });

    expect(copies.map((copy) => copy.path)).toEqual(['/srv/site/a\\b:c', '/srv/site/a\\b:c']);
  });

  it('asks before replacing a file, and replaces it on a yes', async () => {
    const copy = vi
      .fn<CopyDeps['copy']>()
      .mockRejectedValueOnce(exists())
      .mockResolvedValue(undefined);
    const { deps, questions } = fakeDeps({}, { copy });

    const result = await run([at('/home/me', file('a.txt'))], deps);

    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatchObject({
      title: 'Replace the existing file?',
      description: 'a.txt already exists on web-01.',
    });
    // The only file left: nothing to offer "all" for.
    expect(questions[0]!.checkbox).toBeUndefined();
    expect(copy.mock.calls.map(([, request]) => request.overwrite)).toEqual([undefined, true]);
    expect(result).toMatchObject({ copied: 1, skipped: [] });
  });

  it('skips a file the user keeps, and goes on with the rest', async () => {
    const copy = vi
      .fn<CopyDeps['copy']>()
      .mockRejectedValueOnce(exists())
      .mockResolvedValue(undefined);
    const { deps } = fakeDeps({}, { copy, confirm: async () => false });

    const result = await run([at('/home/me', file('a.txt')), at('/home/me', file('b.txt'))], deps);

    expect(result).toMatchObject({ copied: 1, fileCount: 2, skipped: ['a.txt (already exists)'] });
  });

  it('stops asking once every existing file may be replaced', async () => {
    const copy = vi.fn<CopyDeps['copy']>(async (_connId, request) => {
      if (!request.overwrite) throw exists();
    });
    const questions: ConfirmOptions[] = [];
    const { deps } = fakeDeps(
      {},
      {
        copy,
        confirm: async (options) => {
          questions.push(options);
          options.checkbox?.onChecked?.();
          return true;
        },
      },
    );

    const result = await run(
      [at('/home/me', file('a.txt')), at('/home/me', file('b.txt')), at('/home/me', file('c.txt'))],
      deps,
    );

    expect(questions).toHaveLength(1);
    expect(questions[0]!.checkbox?.label).toBe('Replace every file that already exists');
    expect(result.copied).toBe(3);
    // The first file is tried once without, the others go straight to replacing.
    expect(copy.mock.calls.map(([, request]) => request.overwrite === true)).toEqual([false, true, true, true]);
  });

  const many = (count: number) => Array.from({ length: count }, (_, index) => at('/home/me', file(`${index}.txt`)));
  const soon = () => new Promise((resolve) => setTimeout(resolve, 3));

  it('does not ask again about files that were under way when all may be replaced', async () => {
    const copied: string[] = [];
    const copy = vi.fn<CopyDeps['copy']>(async (_connId, request) => {
      await soon();
      const name = request.path.split('/').at(-1)!;
      if (!request.overwrite && Number.parseInt(name) > 2) throw exists();
      copied.push(name);
    });
    const questions: string[] = [];
    const { deps } = fakeDeps({}, {
      copy,
      confirm: async (options) => {
        questions.push((options.description as string));
        options.checkbox?.onChecked?.();
        return true;
      },
    });

    const result = await run(many(9), deps);

    expect(questions).toEqual(['3.txt already exists on web-01.']);
    expect(result).toEqual({ copied: 9, fileCount: 9, folders: 0, skipped: [], cancelled: false });
    expect(copied.toSorted()).toEqual(many(9).map(({ entry }) => entry.name));
  });

  it('copies files whose names differ only in case one after the other', async () => {
    // As a Windows side does, which takes both for one file.
    const there = new Set<string>();
    let underWay = 0;
    const copy = vi.fn<CopyDeps['copy']>(async (_connId, request) => {
      if (/makefile$/i.test(request.path)) expect(++underWay).toBe(1);
      const taken = there.has(request.path.toLowerCase());
      await soon();
      there.add(request.path.toLowerCase());
      if (/makefile$/i.test(request.path)) underWay--;
      if (taken && !request.overwrite) throw exists();
    });
    const { deps, questions } = fakeDeps({}, { copy });

    await run([...many(4), at('/home/me', file('Makefile')), at('/home/me', file('makefile'))], deps);

    expect(questions.map(({ description }) => description)).toEqual(['makefile already exists on web-01.']);
  });

  it('skips each file the user keeps, and asks about them in order', async () => {
    const copy = vi.fn<CopyDeps['copy']>(async (_connId, request) => {
      await soon();
      if (!request.overwrite && /[3457]\.txt$/.test(request.path)) throw exists();
    });
    const questions: string[] = [];
    const { deps } = fakeDeps({}, {
      copy,
      confirm: async (options) => {
        const [name] = (options.description as string).split(' ');
        questions.push(name!);
        return name === '4.txt';
      },
    });

    const result = await run(many(9), deps);

    expect(questions).toEqual(['3.txt', '4.txt', '5.txt', '7.txt']);
    expect(result).toMatchObject({
      copied: 6,
      skipped: ['3.txt (already exists)', '5.txt (already exists)', '7.txt (already exists)'],
    });
  });

  it('arrives in full on a device that allows one open file', async () => {
    let open = 0;
    const copy = vi.fn<CopyDeps['copy']>(async (_connId, _request, onProgress) => {
      open++;
      const refused = open > 1;
      onProgress({ loaded: 5, total: 10, bytesPerSecond: 0 });
      await soon();
      open--;
      if (refused) throw new ApiError(500, 'Failure');
    });
    const { deps } = fakeDeps({}, { copy });
    const seen: number[] = [];

    const result = await run(many(10), deps, { onProgress: ({ loaded, total }) => {
      expect(loaded).toBeLessThanOrEqual(total ?? Infinity);
      seen.push(loaded);
    } });

    expect(result).toMatchObject({ copied: 10, skipped: [] });
    expect(seen).toEqual(seen.toSorted((a, b) => a - b));
  });

  it('counts what was finished when Cancel comes with several under way', async () => {
    const controller = new AbortController();
    const copy = vi.fn<CopyDeps['copy']>(async (_connId, request, _onProgress, signal) => {
      if (request.path.endsWith('/4.txt')) controller.abort(TRANSFER_CANCELLED);
      await soon();
      // The first of them was through already.
      if (!request.path.endsWith('/3.txt')) signal?.throwIfAborted();
    });
    const { deps } = fakeDeps({}, { copy });

    const result = await run(many(20), deps, { signal: controller.signal });

    expect(result.cancelled).toBe(true);
    expect(copy.mock.calls.length).toBeLessThanOrEqual(6);
    expect(result.copied).toBeGreaterThanOrEqual(3);
    expect(result.copied).toBeLessThan(6);
  });

  it('names the file a failure stopped at', async () => {
    const { deps } = fakeDeps({}, { copy: async () => Promise.reject(new ApiError(500, 'Permission denied')) });

    await expect(run([at('/home/me', file('a.txt'))], deps)).rejects.toThrow(
      'Could not copy a.txt: Permission denied',
    );
  });

  it('names the folder that could not be listed or created', async () => {
    const unlisted = fakeDeps();
    await expect(run([at('/home/me', dir('site'))], unlisted.deps)).rejects.toThrow(
      'Could not list site: No such file',
    );

    const uncreated = fakeDeps(
      { '/home/me/site': [] },
      { mkdir: async () => Promise.reject(new ApiError(500, 'Permission denied')) },
    );
    await expect(run([at('/home/me', dir('site'))], uncreated.deps)).rejects.toThrow(
      'Could not create site: Permission denied',
    );
  });

  it('keeps what arrived when the user cancels', async () => {
    const controller = new AbortController();
    const copy = vi.fn<CopyDeps['copy']>(async (_connId, request) => {
      if (request.path.endsWith('b.txt')) {
        controller.abort(TRANSFER_CANCELLED);
        throw TRANSFER_CANCELLED;
      }
    });
    const { deps } = fakeDeps({}, { copy });

    const result = await run(
      [at('/home/me', file('a.txt')), at('/home/me', file('b.txt')), at('/home/me', file('c.txt'))],
      deps,
      { signal: controller.signal },
    );

    expect(result).toMatchObject({ copied: 1, fileCount: 3, cancelled: true });
    expect(copy).toHaveBeenCalledTimes(2);
  });

  it('rejects when it is stopped by anything but Cancel', async () => {
    const controller = new AbortController();
    const gone = new DOMException('The window closed', 'AbortError');
    const { deps } = fakeDeps(
      {},
      {
        copy: async () => {
          controller.abort(gone);
          throw gone;
        },
      },
    );

    await expect(run([at('/home/me', file('a.txt'))], deps, { signal: controller.signal })).rejects.toBe(gone);
  });

  it('reports progress across all the files as one', async () => {
    const seen: CopyProgress[] = [];
    const { deps } = fakeDeps();

    await run([at('/home/me', file('a.txt', 10)), at('/home/me', file('b.txt', 30))], deps, {
      onProgress: (progress) => seen.push(progress),
    });

    const moving = seen.filter((progress) => progress.phase === 'transferring');
    expect(moving.map((progress) => [progress.name, progress.fileIndex, progress.loaded, progress.total])).toEqual([
      ['a.txt', 1, 10, 40],
      ['b.txt', 2, 20, 40],
    ]);
    expect(seen.at(-1)).toMatchObject({ phase: 'complete', name: '2 files', direction: 'upload', loaded: 40, total: 40 });
  });
});

describe('what a finished copy says', () => {
  const done = { copied: 0, fileCount: 0, folders: 0, skipped: [] as string[], cancelled: false };

  it('counts the files, or the folders when there were no files', () => {
    expect(copySummary({ ...done, copied: 3, fileCount: 3 }, 'web-01')).toBe('Copied 3 files to web-01');
    expect(copySummary({ ...done, copied: 1, fileCount: 1 }, 'this computer')).toBe('Copied 1 file to this computer');
    expect(copySummary({ ...done, folders: 2 }, 'web-01')).toBe('Created 2 folders on web-01');
    expect(copySummary(done, 'web-01')).toBe('Nothing was copied');
  });

  it('mentions what was skipped', () => {
    expect(copySummary({ ...done, copied: 2, fileCount: 3, skipped: ['a.txt (already exists)'] }, 'web-01')).toBe(
      'Copied 2 files to web-01; 1 item skipped',
    );
  });

  it('says how far a cancelled copy got', () => {
    expect(copySummary({ ...done, copied: 2, fileCount: 5, cancelled: true }, 'web-01')).toBe(
      'Copy cancelled: 2 of 5 files arrived on web-01',
    );
    expect(copySummary({ ...done, fileCount: 5, cancelled: true }, 'web-01')).toBe('Copy cancelled');
  });
});
