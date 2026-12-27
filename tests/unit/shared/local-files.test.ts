import { describe, expect, it } from 'vitest';
import { localBrowserPath, localNativePath } from '../../../shared/src/local-files.js';

describe('paths of this computer in the file browser', () => {
  it('are the paths themselves where the file system has one root', () => {
    expect(localBrowserPath('/home/me/notes.txt', false)).toBe('/home/me/notes.txt');
    expect(localBrowserPath('/', false)).toBe('/');
    expect(localNativePath('/home/me/notes.txt', false)).toBe('/home/me/notes.txt');
  });

  it('shows nothing for a path that is not absolute', () => {
    expect(localBrowserPath('notes.txt', false)).toBeUndefined();
    expect(localBrowserPath('', false)).toBeUndefined();
  });

  it('puts a Windows drive below one root', () => {
    expect(localBrowserPath('C:\\Users\\me', true)).toBe('/C:/Users/me');
    expect(localBrowserPath('c:\\', true)).toBe('/C:');
    expect(localBrowserPath('D:', true)).toBe('/D:');
    expect(localBrowserPath('C:/Users//me/', true)).toBe('/C:/Users/me');
  });

  it('has no place for a Windows path without a drive', () => {
    expect(localBrowserPath('\\\\server\\share\\file.txt', true)).toBeUndefined();
    expect(localBrowserPath('/home/me', true)).toBeUndefined();
    expect(localBrowserPath('Users\\me', true)).toBeUndefined();
  });

  it('gives Windows its own paths back', () => {
    expect(localNativePath('/C:/Users/me', true)).toBe('C:\\Users\\me');
    expect(localNativePath('/C:', true)).toBe('C:\\');
    expect(localNativePath('/c:/', true)).toBe('C:\\');
  });

  it.each(['/C:/Downloads', '/wsl.localhost/Ubuntu/home/me'])(
    'rejects Windows separators and stream names below %s',
    (folder) => {
      expect(localNativePath(`${folder}/..\\notes.txt`, true)).toBeUndefined();
      expect(localNativePath(`${folder}/a\\b/notes.txt`, true)).toBeUndefined();
      expect(localNativePath(`${folder}/notes.txt:stream`, true)).toBeUndefined();
    },
  );

  it('checks the distribution name too', () => {
    expect(localNativePath('/wsl.localhost/Ubuntu\\home/me', true)).toBeUndefined();
    expect(localNativePath('/wsl.localhost/Ubuntu:stream/me', true)).toBeUndefined();
  });

  it('keeps literal backslashes and colons on other systems', () => {
    const path = '/home/me/a\\b:c';
    expect(localNativePath(path, false)).toBe(path);
  });

  it('names no Windows path for the list of drives or a path outside them', () => {
    expect(localNativePath('/', true)).toBeUndefined();
    expect(localNativePath('/Users/me', true)).toBeUndefined();
    expect(localNativePath('C:\\Users', true)).toBeUndefined();
  });

  it('round-trips a Windows path', () => {
    const native = 'E:\\work\\site\\index.html';
    expect(localNativePath(localBrowserPath(native, true)!, true)).toBe(native);
  });
});
