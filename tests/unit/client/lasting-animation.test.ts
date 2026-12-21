import { describe, expect, it } from 'vitest';
import { inStep, inSteps } from '../../../client/src/lasting-animation.js';

describe('animations that can run for hours', () => {
  it('move once every 50 ms', () => {
    expect(inSteps(1400)).toBe('steps(28)');
    expect(inSteps(600)).toBe('steps(12)');
  });

  it('run on one clock, whenever their marks appeared', () => {
    const animations = [{ startTime: 1234.5 }, { startTime: null }];
    inStep({ getAnimations: () => animations } as unknown as Element);
    expect(animations).toEqual([{ startTime: 0 }, { startTime: 0 }]);
  });

  it('are left alone when a mark goes away, or where the page cannot reach them', () => {
    expect(() => inStep(null)).not.toThrow();
    expect(() => inStep({} as Element)).not.toThrow();
  });
});
