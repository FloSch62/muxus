import { describe, expect, it } from 'vitest';
import {
  editorRefusal,
  fileFallbackText,
  filePreviewFormat,
  filePreviewKindName,
  MAX_PREVIEW_BYTES,
} from '../../../client/src/file-preview.js';

describe('files shown as themselves', () => {
  it('knows pictures, sound, video, PDFs and fonts by their extension', () => {
    expect(filePreviewFormat('shot.png')).toEqual({ kind: 'image', mime: 'image/png' });
    expect(filePreviewFormat('photo.JPG')).toEqual({ kind: 'image', mime: 'image/jpeg' });
    expect(filePreviewFormat('song.flac')).toEqual({ kind: 'audio', mime: 'audio/flac' });
    expect(filePreviewFormat('clip.webm')).toEqual({ kind: 'video', mime: 'video/webm' });
    expect(filePreviewFormat('manual.pdf')).toEqual({ kind: 'pdf', mime: 'application/pdf' });
    expect(filePreviewFormat('Inter.woff2')).toEqual({ kind: 'font', mime: 'font/woff2' });
  });

  it('plays a QuickTime file as the MP4 it is laid out as', () => {
    expect(filePreviewFormat('screen.mov')).toEqual({ kind: 'video', mime: 'video/mp4' });
  });

  it('leaves out formats the engine has no decoder for', () => {
    for (const name of ['clip.ogv', 'clip.avi', 'clip.mkv', 'scan.tiff', 'photo.heic', 'raw.psd']) {
      expect(filePreviewFormat(name), name).toBeUndefined();
    }
  });

  it('marks an SVG as text underneath, so the editor opens it too', () => {
    expect(filePreviewFormat('logo.svg')).toEqual({ kind: 'image', mime: 'image/svg+xml', text: true });
    expect(filePreviewFormat('shot.png')?.text).toBeUndefined();
  });

  it('reads the name at the end of a path of either kind', () => {
    expect(filePreviewFormat('/tmp/shots/j4-mid.png')?.kind).toBe('image');
    expect(filePreviewFormat('C:\\Users\\me\\Pictures\\j4-mid.png')?.kind).toBe('image');
    // The folder's name is not the file's.
    expect(filePreviewFormat('/srv/archive.png/README')).toBeUndefined();
  });

  it('takes text, unknown files and dotfiles for what they are', () => {
    for (const name of ['notes.txt', 'archive.tar.gz', 'report.docx', 'Makefile', '.png', '.gitignore', 'trailing.']) {
      expect(filePreviewFormat(name), name).toBeUndefined();
    }
    // A name that is a property of every object is no format.
    expect(filePreviewFormat('odd.constructor')).toBeUndefined();
    expect(filePreviewFormat('odd.toString')).toBeUndefined();
  });

  it('names each kind for the header', () => {
    expect(filePreviewKindName('image')).toBe('Image');
    expect(filePreviewKindName('pdf')).toBe('PDF');
  });
});

describe('why a file is not shown', () => {
  it('reads the refusals of the editor from their codes', () => {
    expect(editorRefusal('EDITOR_BINARY_FILE')).toBe('binary');
    expect(editorRefusal('EDITOR_NOT_UTF8')).toBe('encoding');
    expect(editorRefusal('EDITOR_FILE_TOO_LARGE')).toBe('too-large');
  });

  it('takes every other failure for one worth trying again', () => {
    expect(editorRefusal(undefined)).toBeUndefined();
    expect(editorRefusal('SFTP_STATUS')).toBeUndefined();
    expect(editorRefusal('toString')).toBeUndefined();
  });

  it('says what the file is instead of what went wrong', () => {
    expect(fileFallbackText('j4-mid.bin', 'binary')).toEqual({
      title: 'j4-mid.bin is not a text file',
      detail: 'The editor shows text only.',
    });
    expect(fileFallbackText('latin1.txt', 'encoding').title).toBe('latin1.txt is not UTF-8 text');
  });

  it('passes on the size the editor stops at', () => {
    expect(
      fileFallbackText('big.log', 'too-large', {
        serverMessage: 'files larger than 8 MiB cannot be opened in the editor',
      }),
    ).toEqual({
      title: 'big.log is too large for the editor',
      detail: 'Files larger than 8 MiB cannot be opened in the editor.',
    });
    expect(fileFallbackText('big.log', 'too-large').detail).toBe('The editor opens smaller files only.');
  });

  it('names the limit of a preview', () => {
    expect(MAX_PREVIEW_BYTES).toBe(256 * 1024 * 1024);
    expect(fileFallbackText('film.mp4', 'preview-too-large').detail).toBe(
      'Files of more than 256 MiB are left to your own programs.',
    );
  });

  it('says what a preview could not do, by the kind of file', () => {
    expect(fileFallbackText('broken.png', 'preview-failed', { kind: 'image' })).toEqual({
      title: 'broken.png cannot be shown here',
      detail: 'It could not be read as an image.',
    });
    expect(fileFallbackText('hevc.mp4', 'preview-failed', { kind: 'video' }).detail).toContain('no decoder');
    expect(fileFallbackText('odd', 'preview-failed').detail).toBe('It could not be read.');
  });
});
