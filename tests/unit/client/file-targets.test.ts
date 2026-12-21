import { describe, expect, it } from 'vitest';
import { deletionRoots } from '../../../client/src/components/files/file-targets.js';
import type { FileRow } from '../../../client/src/sftp-view.js';

function row(key: string, type: FileRow['entry']['type'] = 'file'): FileRow {
  const parts = key.split('/');
  return {
    key,
    entry: { name: parts.at(-1)!, type, ...(type === 'link' ? { target: 'dir' } : {}) },
    depth: parts.length - 1,
    path: '/home/' + key,
  };
}

describe('file pane deletion targets', () => {
  it('keeps selection order and never removes a child twice, even if it was selected first', () => {
    const picked = [row('a/sub/report'), row('b'), row('a/sub', 'dir'), row('a', 'dir'), row('a2/report')];
    expect(deletionRoots(picked).map(({ key }) => key)).toEqual(['b', 'a', 'a2/report']);
  });

  it('treats a link to a folder like a folder and respects full path components', () => {
    const picked = [row('a/link/sub'), row('a/link', 'link'), row('b/link/sub'), row('a/links/sub')];
    expect(deletionRoots(picked).map(({ key }) => key)).toEqual(['a/link', 'b/link/sub', 'a/links/sub']);
  });

  it('preserves the previous pairwise result for overlapping selections', () => {
    const rows = ['a', 'aa', 'b/a'].flatMap((key) => [
      row(key, 'dir'), row(key + '/sub', 'dir'), row(key + '/sub/file'), row(key + '/sibling'),
    ]);
    for (let mask = 0; mask < 1 << rows.length; mask++) {
      const picked = rows.filter((_, n) => mask & (1 << n));
      const roots = picked.filter((candidate) =>
        !picked.some((other) => other.entry.type === 'dir' && candidate.key.startsWith(other.key + '/')),
      );
      expect(deletionRoots(picked)).toEqual(roots);
    }
  });
});
