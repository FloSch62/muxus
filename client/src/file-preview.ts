// Files the editor's place shows as themselves instead of as text: the
// formats the browser engine draws or plays without help. Everything else is
// text for the editor, or a file for one of the user's own programs.

export type FilePreviewKind = 'image' | 'audio' | 'video' | 'pdf' | 'font';

export interface FilePreviewFormat {
  kind: FilePreviewKind;
  /** The type the bytes are handed over as; a download carries none. */
  mime: string;
  /** Text underneath, so the editor opens it as well. */
  text?: true;
}

/**
 * The most a preview fetches. A file is held whole while it is shown, so one
 * larger than this goes to a program that reads it from disk.
 */
export const MAX_PREVIEW_BYTES = 256 * 1024 * 1024;

const image = (mime: string): FilePreviewFormat => ({ kind: 'image', mime });
const audio = (mime: string): FilePreviewFormat => ({ kind: 'audio', mime });
const video = (mime: string): FilePreviewFormat => ({ kind: 'video', mime });
const font = (mime: string): FilePreviewFormat => ({ kind: 'font', mime });

const FORMATS: Readonly<Record<string, FilePreviewFormat>> = {
  apng: image('image/apng'),
  avif: image('image/avif'),
  bmp: image('image/bmp'),
  cur: image('image/x-icon'),
  gif: image('image/gif'),
  ico: image('image/x-icon'),
  jfif: image('image/jpeg'),
  jpeg: image('image/jpeg'),
  jpg: image('image/jpeg'),
  png: image('image/png'),
  svg: { kind: 'image', mime: 'image/svg+xml', text: true },
  webp: image('image/webp'),

  aac: audio('audio/aac'),
  flac: audio('audio/flac'),
  m4a: audio('audio/mp4'),
  mp3: audio('audio/mpeg'),
  oga: audio('audio/ogg'),
  ogg: audio('audio/ogg'),
  opus: audio('audio/ogg'),
  wav: audio('audio/wav'),
  weba: audio('audio/webm'),

  m4v: video('video/mp4'),
  // A QuickTime file is laid out like an MP4, and is played as one.
  mov: video('video/mp4'),
  mp4: video('video/mp4'),
  webm: video('video/webm'),

  pdf: { kind: 'pdf', mime: 'application/pdf' },

  otf: font('font/otf'),
  ttf: font('font/ttf'),
  woff: font('font/woff'),
  woff2: font('font/woff2'),
};

/** How a file of this name, or at this path, is shown as itself; undefined for one that is not. */
export function filePreviewFormat(name: string): FilePreviewFormat | undefined {
  const base = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
  const dot = base.lastIndexOf('.');
  // A dotfile's name is not an extension: `.png` is a hidden file, not a picture.
  if (dot <= 0) return undefined;
  const extension = base.slice(dot + 1).toLowerCase();
  return Object.hasOwn(FORMATS, extension) ? FORMATS[extension] : undefined;
}

/** Comparisons keep the text diff for formats such as SVG. */
export function binaryPreviewFormat(path: string): FilePreviewFormat | undefined {
  const format = filePreviewFormat(path);
  return format?.text ? undefined : format;
}

const KIND_NAMES: Readonly<Record<FilePreviewKind, string>> = {
  image: 'Image',
  audio: 'Audio',
  video: 'Video',
  pdf: 'PDF',
  font: 'Font',
};

/** What the header calls a file shown this way. */
export function filePreviewKindName(kind: FilePreviewKind): string {
  return KIND_NAMES[kind];
}

/** Why the editor turned a file down, from the code its refusal carries. */
export type EditorRefusal = 'binary' | 'encoding' | 'too-large';

const EDITOR_REFUSALS: Readonly<Record<string, EditorRefusal>> = {
  EDITOR_BINARY_FILE: 'binary',
  EDITOR_NOT_UTF8: 'encoding',
  EDITOR_FILE_TOO_LARGE: 'too-large',
};

/** The refusal a failed load stands for; undefined for a failure worth trying again. */
export function editorRefusal(code: string | undefined): EditorRefusal | undefined {
  return code !== undefined && Object.hasOwn(EDITOR_REFUSALS, code) ? EDITOR_REFUSALS[code] : undefined;
}

/** Why a file is not shown: the editor turned it down, or its preview did not work out. */
export type FileFallbackReason = EditorRefusal | 'preview-too-large' | 'preview-failed';

const UNREADABLE: Readonly<Record<FilePreviewKind, string>> = {
  image: 'It could not be read as an image.',
  audio: 'It could not be played. Its format may be one Muxus has no decoder for.',
  video: 'It could not be played. Its format may be one Muxus has no decoder for.',
  pdf: 'It could not be read as a PDF.',
  font: 'It could not be read as a font.',
};

function mebibytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MiB`;
}

/**
 * What to say where a file is not shown. `serverMessage` is the editor's own
 * refusal, which names the size it stops at.
 */
export function fileFallbackText(
  name: string,
  reason: FileFallbackReason,
  options: { kind?: FilePreviewKind; serverMessage?: string } = {},
): { title: string; detail: string } {
  switch (reason) {
    case 'binary':
      return { title: `${name} is not a text file`, detail: 'The editor shows text only.' };
    case 'encoding':
      return { title: `${name} is not UTF-8 text`, detail: 'The editor reads UTF-8 text only.' };
    case 'too-large': {
      const message = options.serverMessage?.trim();
      return {
        title: `${name} is too large for the editor`,
        detail: message ? `${message.charAt(0).toUpperCase()}${message.slice(1)}.` : 'The editor opens smaller files only.',
      };
    }
    case 'preview-too-large':
      return {
        title: `${name} is too large to show here`,
        detail: `Files of more than ${mebibytes(MAX_PREVIEW_BYTES)} are left to your own programs.`,
      };
    case 'preview-failed':
      return {
        title: `${name} cannot be shown here`,
        detail: options.kind ? UNREADABLE[options.kind] : 'It could not be read.',
      };
  }
}
