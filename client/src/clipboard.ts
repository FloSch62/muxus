export type ClipboardContent =
  | { kind: 'text'; text: string }
  | { kind: 'image'; png: Uint8Array<ArrayBuffer> }
  | { kind: 'empty' }
  | { kind: 'unavailable' };

/**
 * Read text from the clipboard. The async Clipboard API has no legacy read
 * fallback (execCommand('paste') never worked reliably), so this returns null
 * when the API is unavailable (plain-http LAN) or the user denied permission.
 */
export async function readFromClipboard(): Promise<string | null> {
  if (!navigator.clipboard?.readText) return null;
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

// Whether the clipboard held a picture and no text when last asked. A right
// click has to be decided as it happens, before the clipboard could be read,
// so terminals ask ahead: when the window gains focus and while the pointer
// moves over them.
const IMAGE_HINT_INTERVAL_MS = 250;
let imageHint = false;
let imageHintAskedAt = Number.NEGATIVE_INFINITY;
let imageHintRequest = 0;
let imageHintWatchesFocus = false;

/** What the last check found: a paste would bring a picture. Always false outside the desktop app. */
export function clipboardHoldsOnlyImageHint(): boolean {
  return imageHint;
}

/** Ask the desktop app again, at most every quarter second unless forced. */
export function refreshClipboardImageHint(force = false): void {
  const desktop = window.muxusDesktop;
  if (!desktop?.clipboardHoldsOnlyImage) return;
  if (!imageHintWatchesFocus) {
    imageHintWatchesFocus = true;
    // Pictures are mostly copied in another program, such as a screenshot tool.
    window.addEventListener('focus', () => refreshClipboardImageHint(true));
  }
  const now = Date.now();
  if (!force && now - imageHintAskedAt < IMAGE_HINT_INTERVAL_MS) return;
  imageHintAskedAt = now;
  const request = ++imageHintRequest;
  void desktop.clipboardHoldsOnlyImage().then(
    (onlyImage) => {
      if (request === imageHintRequest) imageHint = onlyImage === true;
    },
    () => {
      if (request === imageHintRequest) imageHint = false;
    },
  );
}

/** Capture one clipboard snapshot; the packaged app reads text and image in the main process. */
export async function readClipboardContent(): Promise<ClipboardContent> {
  if (window.muxusDesktop?.readClipboardContent) {
    return (await window.muxusDesktop.readClipboardContent()) ?? { kind: 'unavailable' };
  }
  const text = await readFromClipboard();
  if (text === null) return { kind: 'unavailable' };
  return text ? { kind: 'text', text } : { kind: 'empty' };
}

/**
 * Copy text to the clipboard. The async Clipboard API only exists in secure
 * contexts (https/localhost/Electron); when the UI is served over plain http
 * on a LAN address it is undefined, so fall back to a hidden textarea +
 * execCommand. Returns whether the copy succeeded.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      imageHint = false;
      return true;
    } catch {
      // Permission denied or transient failure — try the legacy path.
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    if (ok) imageHint = false;
    return ok;
  } catch {
    return false;
  }
}
