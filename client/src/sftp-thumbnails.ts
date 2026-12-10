import { useEffect, useState } from 'react';
import type { SftpEntry } from '@muxus/shared';
import { apiFetchRaw } from './api/http.js';

// Small pictures of image files for the icon views. An image is fetched like
// any download, scaled down once and kept as a small picture, so a folder of
// photos costs little memory however long it is scrolled.

/** A larger image is shown by its icon: fetching it for a thumbnail would cost more than it shows. */
export const MAX_THUMBNAIL_SOURCE_BYTES = 4 * 1024 * 1024;
/** Drawings are shown as they are, so only small ones. */
const MAX_VECTOR_SOURCE_BYTES = 512 * 1024;
/** Width of the kept picture: enough for the large view on a dense screen. */
const THUMBNAIL_WIDTH = 256;
const MAX_KEPT_THUMBNAILS = 400;
const CONCURRENT_LOADS = 3;

const RASTER_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico']);
const VECTOR_EXTENSIONS = new Set(['svg']);

function extension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Whether the icon views show `entry` as a picture of itself. */
export function hasThumbnail(entry: Pick<SftpEntry, 'name' | 'type' | 'size'>): boolean {
  if (entry.type !== 'file' || !entry.size) return false;
  const kind = extension(entry.name);
  if (VECTOR_EXTENSIONS.has(kind)) return entry.size <= MAX_VECTOR_SOURCE_BYTES;
  return RASTER_EXTENSIONS.has(kind) && entry.size <= MAX_THUMBNAIL_SOURCE_BYTES;
}

/** What tells one version of a file from the next, so a changed image is fetched again. */
export function thumbnailKey(connId: string, path: string, entry: Pick<SftpEntry, 'size' | 'mtimeMs'>): string {
  return `${connId}\0${path}\0${entry.size ?? ''}\0${entry.mtimeMs ?? ''}`;
}

interface Job {
  key: string;
  connId: string;
  path: string;
  vector: boolean;
  /** Cells still waiting for it; one nobody waits for is dropped before it starts. */
  waiting: Set<(url: string | undefined) => void>;
}

// Kept pictures, oldest first; a picture read again moves to the end.
const kept = new Map<string, string>();
// Images that could not be drawn are not fetched again.
const failed = new Set<string>();
const jobs = new Map<string, Job>();
const queue: Job[] = [];
let running = 0;

function keep(key: string, url: string): void {
  kept.set(key, url);
  for (const [oldest, oldUrl] of kept) {
    if (kept.size <= MAX_KEPT_THUMBNAILS) break;
    kept.delete(oldest);
    URL.revokeObjectURL(oldUrl);
  }
}

async function draw(job: Job): Promise<string> {
  const response = await apiFetchRaw(
    `/api/sftp/${encodeURIComponent(job.connId)}/download?path=${encodeURIComponent(job.path)}`,
  );
  const blob = await response.blob();
  if (job.vector) return URL.createObjectURL(new Blob([blob], { type: 'image/svg+xml' }));
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, THUMBNAIL_WIDTH / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no canvas');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    return URL.createObjectURL(await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 }));
  } finally {
    bitmap.close();
  }
}

function pump(): void {
  while (running < CONCURRENT_LOADS) {
    const job = queue.shift();
    if (!job) return;
    if (job.waiting.size === 0) {
      jobs.delete(job.key);
      continue;
    }
    running++;
    void draw(job)
      .then(
        (url) => {
          keep(job.key, url);
          return url;
        },
        () => {
          failed.add(job.key);
          return undefined;
        },
      )
      .then((url) => {
        running--;
        jobs.delete(job.key);
        for (const tell of job.waiting) tell(url);
        pump();
      });
  }
}

/**
 * The picture of an image file, once it is there; undefined until then, and
 * for anything {@link hasThumbnail} turns down. Pass `enabled: false` where no
 * picture is drawn, so nothing is fetched.
 */
export function useThumbnail(
  connId: string,
  path: string,
  entry: SftpEntry,
  enabled: boolean,
): string | undefined {
  const wanted = enabled && hasThumbnail(entry);
  const key = wanted ? thumbnailKey(connId, path, entry) : undefined;
  const [loaded, setLoaded] = useState<{ key: string; url: string | undefined }>();
  useEffect(() => {
    if (!key || kept.has(key) || failed.has(key)) return undefined;
    let job = jobs.get(key);
    if (!job) {
      job = { key, connId, path, vector: VECTOR_EXTENSIONS.has(extension(path)), waiting: new Set() };
      jobs.set(key, job);
      // The cells mounted last are the ones on screen now.
      queue.unshift(job);
    }
    const tell = (url: string | undefined) => setLoaded({ key, url });
    job.waiting.add(tell);
    pump();
    return () => {
      job.waiting.delete(tell);
    };
  }, [key, connId, path]);
  if (!key) return undefined;
  const ready = kept.get(key);
  if (ready) {
    // Read again: it is the last to go.
    kept.delete(key);
    kept.set(key, ready);
    return ready;
  }
  return loaded?.key === key ? loaded.url : undefined;
}
