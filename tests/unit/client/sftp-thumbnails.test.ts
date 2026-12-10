import type {} from '../../../client/src/desktop.js';
import { describe, expect, it } from 'vitest';
import { hasThumbnail, MAX_THUMBNAIL_SOURCE_BYTES, thumbnailKey } from '../../../client/src/sftp-thumbnails.js';

declare global {
  interface ImportMeta {
    readonly env: { readonly DEV: boolean };
  }
}

describe('which files the icon views show as pictures', () => {
  it('are images, whatever the case of their extension', () => {
    expect(hasThumbnail({ name: 'photo.JPG', type: 'file', size: 200_000 })).toBe(true);
    expect(hasThumbnail({ name: 'shot.png', type: 'file', size: 1 })).toBe(true);
    expect(hasThumbnail({ name: 'logo.svg', type: 'file', size: 16_000 })).toBe(true);
    expect(hasThumbnail({ name: 'notes.txt', type: 'file', size: 100 })).toBe(false);
    expect(hasThumbnail({ name: 'png', type: 'file', size: 100 })).toBe(false);
    expect(hasThumbnail({ name: '.png', type: 'file', size: 100 })).toBe(false);
  });

  it('are not folders or links, even with the name of an image', () => {
    expect(hasThumbnail({ name: 'photos.png', type: 'dir', size: 4096 })).toBe(false);
    expect(hasThumbnail({ name: 'latest.png', type: 'link', size: 12 })).toBe(false);
  });

  it('are not empty files or files too large to be worth fetching', () => {
    expect(hasThumbnail({ name: 'empty.png', type: 'file', size: 0 })).toBe(false);
    expect(hasThumbnail({ name: 'unknown.png', type: 'file' })).toBe(false);
    expect(hasThumbnail({ name: 'scan.png', type: 'file', size: MAX_THUMBNAIL_SOURCE_BYTES })).toBe(true);
    expect(hasThumbnail({ name: 'scan.png', type: 'file', size: MAX_THUMBNAIL_SOURCE_BYTES + 1 })).toBe(false);
    // A drawing is shown as it is, so the limit is lower.
    expect(hasThumbnail({ name: 'map.svg', type: 'file', size: 600 * 1024 })).toBe(false);
  });
});

describe('telling one version of an image from the next', () => {
  it('changes with the file, its size, its time and whose file it is', () => {
    const base = thumbnailKey('local', '/home/me/a.png', { size: 10, mtimeMs: 1_000 });

    expect(thumbnailKey('local', '/home/me/a.png', { size: 10, mtimeMs: 1_000 })).toBe(base);
    expect(thumbnailKey('local', '/home/me/a.png', { size: 11, mtimeMs: 1_000 })).not.toBe(base);
    expect(thumbnailKey('local', '/home/me/a.png', { size: 10, mtimeMs: 2_000 })).not.toBe(base);
    expect(thumbnailKey('local', '/home/me/b.png', { size: 10, mtimeMs: 1_000 })).not.toBe(base);
    expect(thumbnailKey('conn-1', '/home/me/a.png', { size: 10, mtimeMs: 1_000 })).not.toBe(base);
  });
});
