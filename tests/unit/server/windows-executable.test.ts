import { describe, expect, it } from 'vitest';
import { resolveWindowsExecutable } from '../../../server/src/local/windows-executable.js';

const WSL = 'C:\\Windows\\System32\\wsl.exe';

function resolve(name: string, PATH: string, files: string[]): string | undefined {
  const present = new Set(files.map((file) => file.toLowerCase()));
  return resolveWindowsExecutable(name, { PATH, SystemRoot: 'C:\\Windows' }, (file) =>
    present.has(file.toLowerCase()),
  );
}

describe('Windows program lookup', () => {
  it('finds a program in the first folder of the PATH that has it', () => {
    const files = ['C:\\a\\tool.exe', 'C:\\b\\tool.exe'];
    expect(resolve('tool.exe', 'C:\\none;"C:\\b";C:\\a', files)).toBe('C:\\b\\tool.exe');
  });

  it('finds one in the last folder of the PATH, and in System32 without any PATH', () => {
    expect(resolve('wsl.exe', 'C:\\tools;C:\\Windows\\System32', [WSL])).toBe(WSL);
    expect(resolve('wsl.exe', '', [WSL])).toBe(WSL);
  });

  it('adds the extension that was left out', () => {
    expect(resolve('wsl', '', [WSL])).toBe(WSL);
  });

  it('never looks in the working directory', () => {
    const asked: string[] = [];
    const found = resolveWindowsExecutable('wsl.exe', { PATH: '.;;relative' }, (file) => {
      asked.push(file);
      return false;
    });
    expect(found).toBeUndefined();
    expect(asked).toEqual([WSL, 'C:\\Windows\\wsl.exe']);
  });

  it('leaves a path as it is', () => {
    expect(resolve('"C:\\my tools\\sh.exe"', '', [])).toBe('C:\\my tools\\sh.exe');
  });
});
