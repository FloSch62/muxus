import { describe, expect, it } from 'vitest';
import { processMemory, tasklistMemory } from '../../../server/src/sr-language/process-memory.js';

describe('the memory srpls holds', () => {
  it('reads the memory column of tasklist in any system language', () => {
    expect(tasklistMemory('"srpls.exe","4242","Console","1","432,104 K"\r\n')).toBe(432_104 * 1024);
    expect(tasklistMemory('"srpls.exe","4242","Konsole","1","432.104 K"\r\n')).toBe(432_104 * 1024);
    expect(tasklistMemory('"srpls.exe","4242","Console","1","432 104 Ko"\r\n')).toBe(432_104 * 1024);
    expect(tasklistMemory('"srpls.exe","4242","Services","0","8 K"')).toBe(8 * 1024);
  });

  it('reads nothing when tasklist lists no process', () => {
    expect(tasklistMemory('INFO: No tasks are running which match the specified criteria.\r\n')).toBeUndefined();
    expect(tasklistMemory('INFORMATION: Es werden keine Aufgaben mit den angegebenen Kriterien ausgeführt.\r\n')).toBeUndefined();
    expect(tasklistMemory('')).toBeUndefined();
  });

  it('reads the memory of a running program on this system', async () => {
    const bytes = await processMemory(process.pid);
    if (['linux', 'darwin', 'win32'].includes(process.platform)) {
      expect(bytes).toBeGreaterThan(1024 * 1024);
      expect(bytes).toBeLessThan(64 * 1024 * 1024 * 1024);
    } else {
      expect(bytes).toBeUndefined();
    }
  });

  it('reads nothing for a program that is gone', async () => {
    expect(await processMemory(2 ** 22 + 7)).toBeUndefined();
  });
});
