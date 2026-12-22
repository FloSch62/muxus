import { describe, expect, it } from 'vitest';
import { railHeight, railItemsOver } from '../../../client/src/components/sidebar/flow-geometry.js';

describe('items a short sidebar rail leaves out', () => {
  it('is none while all of them fit, to the pixel', () => {
    expect(railItemsOver(railHeight(11), 11)).toBe(0);
    expect(railItemsOver(900, 11)).toBe(0);
    expect(railItemsOver(Infinity, 11)).toBe(0);
  });

  it('is as many as it takes for the rest to fit, and no more', () => {
    for (let height = 100; height < railHeight(11); height++) {
      const over = railItemsOver(height, 11);
      expect(railHeight(11 - over), `${height}`).toBeLessThanOrEqual(height);
      expect(railHeight(11 - over + 1), `${height}`).toBeGreaterThan(height);
    }
  });
});
