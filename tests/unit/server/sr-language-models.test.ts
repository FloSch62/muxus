import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  installSrpls,
  installedSrplsVersions,
  removeOtherSrplsVersions,
  srplsBinaryPath,
} from '../../../server/src/sr-language/install.js';
import {
  ModelCatalog,
  compareVersions,
  directoryBytes,
  installedVersions,
  modelDirectory,
  nearestVersion,
  parseVersion,
  removeModels,
} from '../../../server/src/sr-language/models.js';
import { extractTarGz, safeEntryPath } from '../../../server/src/sr-language/tar.js';

// A minimal tar writer, so the tests do not rely on a tar program.
function header(name: string, type: string, size: number, prefix = ''): Buffer {
  const block = Buffer.alloc(512);
  block.write(name, 0, 100, 'utf8');
  block.write('0000644\0', 100);
  block.write('0000000\0', 108);
  block.write('0000000\0', 116);
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  block.write('00000000000\0', 136);
  block.fill(0x20, 148, 156);
  block.write(type, 156);
  block.write('ustar\0', 257);
  block.write('00', 263);
  if (prefix) block.write(prefix, 345, 155);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return block;
}

function entry(name: string, type: string, body: Buffer | string = '', prefix = ''): Buffer {
  const data = Buffer.from(body);
  return Buffer.concat([header(name, type, data.length, prefix), data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

function paxRecord(key: string, value: string): string {
  const text = ` ${key}=${value}\n`;
  let length = text.length + 1;
  while (String(length).length + text.length !== length) length = String(length).length + text.length;
  return `${length}${text}`;
}

function tarGz(...entries: Buffer[]): Buffer {
  return gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
}

let scratch: string;
beforeEach(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), 'muxus-srpls-'));
});
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function tree(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string) => {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        out.push(`${path.relative(root, full)}/`);
        await walk(full);
      } else out.push(path.relative(root, full));
    }
  };
  await walk(root);
  return out.sort();
}

describe('model archives', () => {
  it('unpacks folders and files below the top folder, with long names from pax and GNU headers', async () => {
    const longFolder = `${'deep-'.repeat(25)}dir`;
    const big = Buffer.alloc(300_000, 'y');
    const archive = tarGz(
      entry('pax_global_header', 'g', paxRecord('comment', 'abc123')),
      entry('nokia-models-abc123/', '5'),
      entry('nokia-models-abc123/README.md', '0', 'models'),
      entry('PaxHeader', 'x', paxRecord('path', `nokia-models-abc123/${longFolder}/a.yang`)),
      entry('truncated-name', '0', 'module a {}'),
      entry('././@LongLink', 'L', `nokia-models-abc123/${longFolder}/b.yang\0`),
      entry('truncated-too', '0', 'module b {}'),
      entry('big.yang', '0', big, 'nokia-models-abc123/yang'),
      entry('nokia-models-abc123/link.yang', '2'),
    );

    const result = await extractTarGz(Readable.from([archive]), path.join(scratch, 'out'), { strip: 1 });

    expect(result.files).toBe(4);
    expect(await tree(path.join(scratch, 'out'))).toEqual([
      'README.md',
      `${longFolder}/`,
      `${longFolder}/a.yang`,
      `${longFolder}/b.yang`,
      'yang/',
      'yang/big.yang',
    ]);
    expect(await readFile(path.join(scratch, 'out', longFolder, 'b.yang'), 'utf8')).toBe('module b {}');
    expect((await stat(path.join(scratch, 'out', 'yang', 'big.yang'))).size).toBe(big.length);
  });

  it('reads an archive that arrives a few bytes at a time', async () => {
    const archive = tarGz(entry('top/a.yang', '0', 'x'.repeat(1500)), entry('top/b.yang', '0', 'y'));
    const pieces = Array.from({ length: Math.ceil(archive.length / 7) }, (_, index) => archive.subarray(index * 7, index * 7 + 7));
    await extractTarGz(Readable.from(pieces), path.join(scratch, 'out'), { strip: 1 });
    expect(await readFile(path.join(scratch, 'out', 'a.yang'), 'utf8')).toBe('x'.repeat(1500));
    expect(await readFile(path.join(scratch, 'out', 'b.yang'), 'utf8')).toBe('y');
  });

  it('writes nothing outside the destination', async () => {
    const archive = tarGz(
      entry('top/../../escape.txt', '0', 'no'),
      entry('/etc/absolute.txt', '0', 'no'),
      entry('top/ok.txt', '0', 'yes'),
    );
    await extractTarGz(Readable.from([archive]), path.join(scratch, 'out'), { strip: 1 });
    expect(await tree(scratch)).toEqual(['out/', 'out/ok.txt']);

    expect(safeEntryPath('top/../x', 1)).toBeUndefined();
    expect(safeEntryPath('top\\x', 1)).toBeUndefined();
    expect(safeEntryPath('/top/x', 1)).toBeUndefined();
    expect(safeEntryPath('top/', 1)).toBeUndefined();
    expect(safeEntryPath('./top/./a/b', 1)).toBe('a/b');
  });

  it('stops on an archive that unpacks too large, and on something that is not tar', async () => {
    await expect(
      extractTarGz(Readable.from([tarGz(entry('top/a', '0', 'x'.repeat(2000)))]), path.join(scratch, 'a'), { strip: 1, maxBytes: 1000 }),
    ).rejects.toThrow('larger than allowed');
    await expect(
      extractTarGz(Readable.from([gzipSync(Buffer.alloc(1024, 'z'))]), path.join(scratch, 'b')),
    ).rejects.toThrow('not a tar archive');
  });
});

describe('release versions', () => {
  it('reads SR OS and SR Linux releases', () => {
    expect(parseVersion('25.10.R1')).toEqual({ major: 25, minor: 10, revision: 1 });
    expect(parseVersion('25.10.r12')).toEqual({ major: 25, minor: 10, revision: 12 });
    expect(parseVersion('26.3.1')).toEqual({ major: 26, minor: 3, revision: 1 });
    expect(parseVersion('25.10')).toEqual({ major: 25, minor: 10, revision: -1 });
    expect(parseVersion('latest')).toBeUndefined();
    expect(['24.10.R5', '25.3.R1', '25.10.R2', '25.10.R10', '23.7.R1'].sort(compareVersions)).toEqual([
      '23.7.R1',
      '24.10.R5',
      '25.3.R1',
      '25.10.R2',
      '25.10.R10',
    ]);
  });

  it('chooses the nearest release of the same major.minor', () => {
    const published = ['25.10.R1', '25.10.R3', '25.10.R5', '26.3.R1'];
    expect(nearestVersion('25.10.r3', published)).toBe('25.10.R3');
    expect(nearestVersion('25.10.R4', published)).toBe('25.10.R3');
    expect(nearestVersion('25.10.R9', published)).toBe('25.10.R5');
    expect(nearestVersion('26.3.R0', published)).toBe('26.3.R1');
    expect(nearestVersion('25.10', published)).toBe('25.10.R5');
    expect(nearestVersion('25.7.R1', published)).toBeUndefined();
    expect(nearestVersion('nonsense', published)).toBeUndefined();
  });
});

function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

describe('model catalog', () => {
  it('reads every page of tags once, keeps them twelve hours, and keeps the old list offline', async () => {
    const calls: string[] = [];
    let offline = false;
    let now = 1_000_000;
    const page1 = Array.from({ length: 100 }, (_, index) => ({ name: index === 0 ? 'sros_26.3.r1' : `unrelated-${index}` }));
    const fetchFake = (async (input: string | URL | Request) => {
      const url = urlOf(input);
      calls.push(url);
      if (offline) throw new Error('offline');
      return jsonResponse(url.endsWith('page=1') ? page1 : [{ name: 'sros_25.10.r1' }, { name: 'sros_25.10.r3' }]);
    }) as typeof fetch;
    const catalog = new ModelCatalog({ cacheDirectory: scratch, home: scratch, fetch: fetchFake, now: () => now });

    expect(await catalog.available('sros')).toEqual(['26.3.R1', '25.10.R3', '25.10.R1']);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toBe('https://api.github.com/repos/nokia/7x50_YangModels/tags?per_page=100&page=1');
    await catalog.available('sros');
    expect(calls).toHaveLength(2);

    // A new process reads the list from disk.
    const reopened = new ModelCatalog({ cacheDirectory: scratch, home: scratch, fetch: fetchFake, now: () => now });
    expect(await reopened.available('sros')).toEqual(['26.3.R1', '25.10.R3', '25.10.R1']);
    expect(calls).toHaveLength(2);

    now += 13 * 60 * 60 * 1000;
    offline = true;
    expect(await catalog.available('sros')).toEqual(['26.3.R1', '25.10.R3', '25.10.R1']);
    expect(calls).toHaveLength(3);
  });

  it('downloads the nearest published models into place, shared by callers asking at once', async () => {
    const archive = tarGz(
      entry('pax_global_header', 'g', paxRecord('comment', 'c0ffee')),
      entry('srl_nokia-interfaces.yang', '0', 'module srl_nokia-interfaces {}', 'nokia-srlinux-yang-models-c0ffee/srlinux-yang-models/srl_nokia/models/interfaces'),
    );
    const calls: string[] = [];
    const fetchFake = (async (input: string | URL | Request) => {
      const url = urlOf(input);
      calls.push(url);
      if (url.includes('/tags?')) return jsonResponse([{ name: 'v26.3.1' }, { name: 'v26.3.2' }, { name: 'v25.10.3' }]);
      return new Response(new Uint8Array(archive));
    }) as typeof fetch;
    const catalog = new ModelCatalog({ cacheDirectory: scratch, home: scratch, fetch: fetchFake });
    const progress: number[] = [];

    const [first, second] = await Promise.all([
      catalog.download('srlinux', '26.3.4', (update) => progress.push(update.received)),
      catalog.download('srlinux', '26.3.4'),
    ]);

    expect(first).toBe('26.3.2');
    expect(second).toBe('26.3.2');
    expect(calls.filter((url) => url.includes('/tarball/'))).toEqual([
      'https://api.github.com/repos/nokia/srlinux-yang-models/tarball/refs/tags/v26.3.2',
    ]);
    expect(progress.at(-1)).toBe(archive.length);
    const directory = modelDirectory('srlinux', '26.3.2', scratch);
    expect(directory).toBe(path.join(scratch, '.srpls', 'srlinux', 'yang', 'srlinux_26.3.2'));
    expect(await readFile(path.join(directory, 'srlinux-yang-models/srl_nokia/models/interfaces/srl_nokia-interfaces.yang'), 'utf8')).toBe(
      'module srl_nokia-interfaces {}',
    );
    expect(await installedVersions('srlinux', scratch)).toEqual(['26.3.2']);
    expect(await directoryBytes(directory)).toBe('module srl_nokia-interfaces {}'.length);

    // Already there: nothing is downloaded again.
    await catalog.download('srlinux', '26.3.2');
    expect(calls.filter((url) => url.includes('/tarball/'))).toHaveLength(1);

    expect(await removeModels('srlinux', '26.3.2', scratch)).toBe(true);
    expect(await removeModels('srlinux', '26.3.2', scratch)).toBe(false);
    expect(await installedVersions('srlinux', scratch)).toEqual([]);
  });

  it('fails a download that breaks off, and leaves no half release behind', async () => {
    const archive = tarGz(entry('top/a.yang', '0', 'x'.repeat(100_000)));
    const fetchFake = (async (input: string | URL | Request) => {
      if (urlOf(input).includes('/tags?')) return jsonResponse([{ name: 'sros_25.10.r1' }]);
      let sent = false;
      return new Response(
        new ReadableStream({
          pull(controller) {
            if (sent) controller.error(new Error('connection reset'));
            else controller.enqueue(archive.subarray(0, 200));
            sent = true;
          },
        }),
      );
    }) as typeof fetch;
    const catalog = new ModelCatalog({ cacheDirectory: scratch, home: scratch, fetch: fetchFake });

    await expect(catalog.download('sros', '25.10.R1')).rejects.toThrow('connection reset');
    expect(await readdir(path.join(scratch, '.srpls', 'sros', 'yang'))).toEqual([]);
  });

  it('says when Nokia published no models for a release', async () => {
    const fetchFake = (async () => jsonResponse([{ name: 'sros_25.10.r1' }])) as unknown as typeof fetch;
    const catalog = new ModelCatalog({ cacheDirectory: scratch, home: scratch, fetch: fetchFake });
    await expect(catalog.download('sros', '19.10.R1')).rejects.toThrow('Nokia published no YANG models for 19.10.R1');
  });
});

describe('srpls download', () => {
  const program = Buffer.from('#!/bin/sh\necho srpls\n');
  const asset = {
    name: 'srpls-linux-amd64',
    url: 'https://example.invalid/srpls-linux-amd64',
    sha256: createHash('sha256').update(program).digest('hex'),
  };

  it('keeps the program only when its digest is the pinned one', async () => {
    const binary = path.join(scratch, 'bin', '0.1.8', 'srpls');
    await installSrpls(binary, { asset, fetch: (async () => new Response(new Uint8Array(program))) as unknown as typeof fetch });
    expect(await readFile(binary)).toEqual(program);
    if (process.platform !== 'win32') expect((await stat(binary)).mode & 0o777).toBe(0o755);

    const other = path.join(scratch, 'other', 'srpls');
    await expect(
      installSrpls(other, { asset, fetch: (async () => new Response('swapped')) as unknown as typeof fetch }),
    ).rejects.toThrow('not the release Muxus expects');
    await expect(stat(other)).rejects.toThrow();
    await expect(stat(path.dirname(other))).rejects.toThrow();
  });

  it('lists the releases on disk newest first, and removes all but the one kept', async () => {
    const directory = path.join(scratch, 'srpls');
    for (const version of ['0.1.8', '0.1.10', '0.1.9', '0.2.0-rc.1']) {
      const binary = srplsBinaryPath(directory, asset, version);
      await mkdir(path.dirname(binary), { recursive: true });
      await writeFile(binary, program);
    }
    // A release whose download never finished, and what else lives here.
    await mkdir(path.join(directory, '0.1.7'), { recursive: true });
    await writeFile(path.join(directory, '0.1.7', 'srpls.1a2b.part'), 'half');
    await writeFile(path.join(directory, 'tags-sros.json'), '{}');
    await mkdir(path.join(directory, 'notes'));

    expect(await installedSrplsVersions(directory, asset)).toEqual(['0.2.0-rc.1', '0.1.10', '0.1.9', '0.1.8']);
    expect((await removeOtherSrplsVersions(directory, '0.1.10')).sort()).toEqual(['0.1.7', '0.1.8', '0.1.9', '0.2.0-rc.1']);
    expect((await readdir(directory)).sort()).toEqual(['0.1.10', 'notes', 'tags-sros.json']);
    expect(await installedSrplsVersions(directory, asset)).toEqual(['0.1.10']);
    expect(await installedSrplsVersions(path.join(scratch, 'nothing'), asset)).toEqual([]);
  });
});
