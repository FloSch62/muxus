import { describe, expect, it } from 'vitest';
import { inTileZone } from '../../../client/src/tab-drag.js';

describe('where on a tab a drop tiles', () => {
  const tab = { left: 100, width: 150 };

  it('is its middle third', () => {
    expect(inTileZone(151, tab)).toBe(true);
    expect(inTileZone(175, tab)).toBe(true);
    expect(inTileZone(199, tab)).toBe(true);
  });

  it('leaves the outer thirds to the order of the tabs', () => {
    expect(inTileZone(101, tab)).toBe(false);
    expect(inTileZone(149, tab)).toBe(false);
    expect(inTileZone(201, tab)).toBe(false);
    expect(inTileZone(249, tab)).toBe(false);
  });
});
