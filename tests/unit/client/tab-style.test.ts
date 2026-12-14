import { expect, it } from 'vitest';
import { tabSurfaceSx } from '../../../client/src/components/tab-style.js';
import { buildTheme } from '../../../client/src/theme.js';

it.each(['light', 'dark'] as const)('uses the %s tab tint when the shared strip hides group headers', (mode) => {
  const theme = buildTheme(mode);
  for (const active of [false, true]) {
    const flat = tabSurfaceSx(theme, { active, colored: true, mode: 'flat' });
    const independent = tabSurfaceSx(theme, { active, colored: true, mode: 'independent' });
    const grouped = tabSurfaceSx(theme, { active, colored: true, mode: 'grouped' });
    const neutral = tabSurfaceSx(theme, { active, colored: false, mode: 'flat' });
    expect(flat['--tab-bg']).toBe(independent['--tab-bg']);
    expect(flat['--tab-bg']).not.toBe(neutral['--tab-bg']);
    expect(grouped['--tab-bg']).toBe(neutral['--tab-bg']);
  }
});
