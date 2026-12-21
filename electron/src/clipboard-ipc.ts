import { clipboard, ipcMain } from 'electron';
import { isManagedWindowSender } from './managed-windows.js';

const CLIPBOARD_IMAGE_MAX_BYTES = 18 * 1024 * 1024;
const CLIPBOARD_IMAGE_MAX_PIXELS = 32 * 1024 * 1024;

type DesktopClipboardContent =
  | { kind: 'text'; text: string }
  | { kind: 'image'; png: Uint8Array<ArrayBuffer> }
  | { kind: 'empty' };

/** Width and height from a PNG's IHDR chunk, read without decoding the pixels. */
function pngDimensions(png: Uint8Array): { width: number; height: number } | undefined {
  // 8-byte signature, then the IHDR chunk: length, type, width, height.
  if (png.byteLength < 24) return undefined;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) return undefined;
  if (view.getUint32(12) !== 0x49484452) return undefined;
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export function registerClipboardHandlers(): void {
  ipcMain.handle(
    'muxus:read-clipboard-content',
    async (event): Promise<DesktopClipboardContent | undefined> => {
      if (!isManagedWindowSender(event)) return undefined;
      const text = await clipboard.readText();
      if (text) return { kind: 'text', text };

      const item = (await clipboard.read()).find((candidate) => candidate.types.includes('image/png'));
      if (!item) return { kind: 'empty' };
      // Every type but the bookmark one resolves to a Blob.
      const blob = (await item.getType('image/png')) as Blob;
      if (blob.size > CLIPBOARD_IMAGE_MAX_BYTES) {
        throw new Error('The clipboard image is too large to paste.');
      }

      // Check the header before anything decodes it: a small PNG can still
      // declare dimensions that would need gigabytes once expanded.
      const png = new Uint8Array(await blob.arrayBuffer());
      const size = pngDimensions(png);
      if (!size) throw new Error('The clipboard image could not be read.');
      const { width, height } = size;
      const pixels = width * height;
      if (
        width <= 0 ||
        height <= 0 ||
        !Number.isFinite(pixels) ||
        pixels > CLIPBOARD_IMAGE_MAX_PIXELS ||
        png.byteLength > CLIPBOARD_IMAGE_MAX_BYTES
      ) {
        throw new Error('The clipboard image is too large to paste.');
      }
      return { kind: 'image', png };
    },
  );

  // Whether a paste would bring a picture: a PNG and no text, the order the
  // read above takes. Cheap enough to ask before each right click.
  ipcMain.handle('muxus:clipboard-holds-only-image', async (event): Promise<boolean> => {
    if (!isManagedWindowSender(event)) return false;
    if (!(await clipboard.has('image/png'))) return false;
    return !(await clipboard.readText());
  });
}
