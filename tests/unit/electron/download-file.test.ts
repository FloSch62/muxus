import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  beginDownload,
  commitDownload,
  discardDownload,
  PickedDownloads,
  writeDownload,
} from '../../../electron/src/download-file.js';

let root: string | undefined;

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

async function scratch(): Promise<string> {
  // The temporary folder can itself be a link, as on macOS.
  root = await realpath(await mkdtemp(path.join(tmpdir(), 'muxus-download-test-')));
  return root;
}

const bytes = (text: string) => new TextEncoder().encode(text);

describe('a download to a picked file', () => {
  it('resumes after a short write without duplicating any bytes', async () => {
    const target = path.join(await scratch(), 'short.bin');
    const download = await beginDownload(target);
    const write = download.handle.write.bind(download.handle);
    vi.spyOn(download.handle, 'write').mockImplementationOnce(() => write('abc'));

    await writeDownload(download, bytes('abcdef'));
    await commitDownload(download);
    expect(await readFile(target, 'utf8')).toBe('abcdef');
  });

  it('stops if the file system makes no progress', async () => {
    const download = await beginDownload(path.join(await scratch(), 'stalled.bin'));
    vi.spyOn(download.handle, 'write').mockResolvedValueOnce({ bytesWritten: 0, buffer: '' });
    await expect(writeDownload(download, bytes('data'))).rejects.toThrow('could not be written');
    await discardDownload(download);
  });

  it('leaves a file of that name alone until every byte is on disk', async () => {
    const directory = await scratch();
    const target = path.join(directory, 'router.cfg');
    await writeFile(target, 'last week');

    const download = await beginDownload(target);
    await writeDownload(download, bytes('this '));
    await writeDownload(download, bytes('week'));

    expect(await readFile(target, 'utf8')).toBe('last week');
    expect(path.dirname(download.partial)).toBe(directory);
    expect(path.basename(download.partial)).toMatch(/^router\.cfg\.[0-9a-f]{8}\.part$/);

    await commitDownload(download);

    expect(await readFile(target, 'utf8')).toBe('this week');
    expect(await readdir(directory)).toEqual(['router.cfg']);
  });

  it('keeps the old file and removes its own when the download is dropped', async () => {
    const directory = await scratch();
    const target = path.join(directory, 'router.cfg');
    await writeFile(target, 'last week');

    const download = await beginDownload(target);
    await writeDownload(download, bytes('half of th'));
    await discardDownload(download);

    expect(await readFile(target, 'utf8')).toBe('last week');
    expect(await readdir(directory)).toEqual(['router.cfg']);
  });

  it('creates nothing under a new name when the download is dropped', async () => {
    const directory = await scratch();

    const download = await beginDownload(path.join(directory, 'big.iso'));
    await writeDownload(download, bytes('partial'));
    expect(await readdir(directory)).toEqual([path.basename(download.partial)]);
    await discardDownload(download);

    expect(await readdir(directory)).toEqual([]);
  });

  it('saves an empty file', async () => {
    const directory = await scratch();
    const target = path.join(directory, 'empty.log');

    await commitDownload(await beginDownload(target));

    expect((await stat(target)).size).toBe(0);
  });

  it.skipIf(process.platform === 'win32')('keeps the permissions of the file it replaces', async () => {
    const directory = await scratch();
    const target = path.join(directory, 'id_ed25519');
    await writeFile(target, 'old key');
    await chmod(target, 0o600);

    const download = await beginDownload(target);
    expect((await stat(download.partial)).mode & 0o777).toBe(0o600);
    await writeDownload(download, bytes('new key'));
    await commitDownload(download);

    expect((await stat(target)).mode & 0o777).toBe(0o600);
    expect(await readFile(target, 'utf8')).toBe('new key');
  });

  it.skipIf(process.platform === 'win32')('writes through a picked link', async () => {
    const directory = await scratch();
    const real = path.join(directory, 'real.txt');
    const link = path.join(directory, 'link.txt');
    await writeFile(real, 'old');
    await symlink(real, link);

    const download = await beginDownload(link);
    await writeDownload(download, bytes('new'));
    await commitDownload(download);

    expect(await readFile(real, 'utf8')).toBe('new');
    expect((await readdir(directory)).sort()).toEqual(['link.txt', 'real.txt']);
  });

  it.skipIf(process.platform === 'win32')('still saves under a name as long as the file system allows', async () => {
    const directory = await scratch();
    const target = path.join(directory, `${'n'.repeat(251)}.bin`);

    const download = await beginDownload(target);
    expect(path.basename(download.partial)).toMatch(/^download\.[0-9a-f]{8}\.part$/);
    await writeDownload(download, bytes('fits'));
    await commitDownload(download);

    expect(await readFile(target, 'utf8')).toBe('fits');
  });

  it('removes its own file and reports why when the name cannot be taken', async () => {
    const directory = await scratch();
    const target = path.join(directory, 'taken');
    const download = await beginDownload(target);
    await writeDownload(download, bytes('data'));
    // A folder appeared under the picked name in the meantime.
    await mkdir(target);

    await expect(commitDownload(download)).rejects.toThrow();

    expect(await readdir(directory)).toEqual(['taken']);
    expect((await stat(target)).isDirectory()).toBe(true);
  });
});

describe('downloads picked by a window', () => {
  it('creates nothing until bytes arrive, then saves under the picked name', async () => {
    const directory = await scratch();
    const target = path.join(directory, 'big.iso');
    const downloads = new PickedDownloads();

    const id = downloads.add(target, 7);
    expect(await readdir(directory)).toEqual([]);

    await downloads.write(id, 7, bytes('one '));
    await downloads.write(id, 7, bytes('two'));
    expect(await downloads.finish(id, 7)).toBe(target);

    expect(await readFile(target, 'utf8')).toBe('one two');
    expect(await readdir(directory)).toEqual(['big.iso']);
    // Finished: the id opens nothing any more.
    await expect(downloads.write(id, 7, bytes('more'))).rejects.toThrow('no longer open');
  });

  it('saves an empty remote file that never sent a chunk', async () => {
    const directory = await scratch();
    const target = path.join(directory, 'empty.log');
    const downloads = new PickedDownloads();

    await downloads.finish(downloads.add(target, 7), 7);

    expect((await stat(target)).size).toBe(0);
  });

  it('keeps the file a cancelled download was to replace', async () => {
    const directory = await scratch();
    const target = path.join(directory, 'router.cfg');
    await writeFile(target, 'last week');
    const downloads = new PickedDownloads();

    const id = downloads.add(target, 7);
    await downloads.write(id, 7, bytes('half'));
    await downloads.cancel(id, 7);

    expect(await readFile(target, 'utf8')).toBe('last week');
    expect(await readdir(directory)).toEqual(['router.cfg']);
    await expect(downloads.finish(id, 7)).rejects.toThrow('no longer open');
  });

  it('forgets a pick the host refused before sending anything', async () => {
    const directory = await scratch();
    const downloads = new PickedDownloads();

    const id = downloads.add(path.join(directory, 'secret.key'), 7);
    await downloads.cancel(id, 7);

    expect(await readdir(directory)).toEqual([]);
  });

  it('lets a window reach only its own downloads', async () => {
    const directory = await scratch();
    const target = path.join(directory, 'mine.txt');
    const downloads = new PickedDownloads();
    const id = downloads.add(target, 7);
    await downloads.write(id, 7, bytes('mine'));

    await expect(downloads.write(id, 8, bytes('theirs'))).rejects.toThrow('no longer open');
    await expect(downloads.finish(id, 8)).rejects.toThrow('no longer open');
    await downloads.cancel(id, 8);
    await expect(downloads.write('no-such-id', 7, bytes('x'))).rejects.toThrow('no longer open');
    await expect(downloads.write(undefined, 7, bytes('x'))).rejects.toThrow('no longer open');

    await downloads.finish(id, 7);
    expect(await readFile(target, 'utf8')).toBe('mine');
  });

  it('drops the unfinished downloads of a closed window and no others', async () => {
    const directory = await scratch();
    const downloads = new PickedDownloads();
    const closed = downloads.add(path.join(directory, 'closed.bin'), 7);
    const open = downloads.add(path.join(directory, 'open.bin'), 8);
    await downloads.write(closed, 7, bytes('half'));
    await downloads.write(open, 8, bytes('whole'));

    await downloads.cancelAll(7);

    await expect(downloads.write(closed, 7, bytes('more'))).rejects.toThrow('no longer open');
    await downloads.finish(open, 8);
    expect(await readdir(directory)).toEqual(['open.bin']);
  });

  it('does not leave a file behind when the window closes while it is being created', async () => {
    const directory = await scratch();
    const downloads = new PickedDownloads();
    const id = downloads.add(path.join(directory, 'racing.bin'), 7);

    const write = downloads.write(id, 7, bytes('first'));
    const closing = downloads.cancelAll(7);

    await expect(write).rejects.toThrow('no longer open');
    await closing;
    expect(await readdir(directory)).toEqual([]);
  });

  it('reports a folder it cannot write to and leaves the pick to be cancelled', async () => {
    const directory = await scratch();
    const downloads = new PickedDownloads();
    const id = downloads.add(path.join(directory, 'missing', 'file.bin'), 7);

    await expect(downloads.write(id, 7, bytes('data'))).rejects.toThrow(/ENOENT/);
    await downloads.cancel(id, 7);

    expect(await readdir(directory)).toEqual([]);
  });

  it('sweeps unfinished files when the app quits', async () => {
    const directory = await scratch();
    const kept = path.join(directory, 'kept.txt');
    await writeFile(kept, 'kept');
    const downloads = new PickedDownloads();
    const unfinished = downloads.add(kept, 7);
    const finished = downloads.add(path.join(directory, 'done.txt'), 7);
    await downloads.write(unfinished, 7, bytes('half'));
    await downloads.write(finished, 7, bytes('done'));
    await downloads.finish(finished, 7);

    downloads.removePartialsSync();

    expect((await readdir(directory)).sort()).toEqual(['done.txt', 'kept.txt']);
    expect(await readFile(kept, 'utf8')).toBe('kept');
    // The file handle of the swept download is still to be closed.
    await downloads.cancelAll(7);
  });
});
