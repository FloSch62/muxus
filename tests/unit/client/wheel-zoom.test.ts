import { describe, expect, it } from 'vitest';
import { wheelZoomCounter, type WheelTurn } from '../../../client/src/terminal/wheel-zoom.js';

/**
 * The shapes below are what Chromium hands a page, as logged from Electron:
 * a notch is `wheelDeltaY` 120 everywhere, while `deltaY` is 120 on Linux and
 * 100 on Windows; a smooth wheel splits the notch over several events; a
 * touchpad pinch claims a whole notch in every event.
 */
interface Shape {
  deltaY: number;
  wheelDeltaY?: number;
  deltaMode?: number;
}

/** Feeds events `gap` ms apart and returns the font steps taken, summed. */
function turn(count: (event: WheelTurn) => number, shapes: Shape[], gap: number, start = 1000): number {
  let steps = 0;
  shapes.forEach((shape, index) => {
    steps += count({ deltaMode: 0, ...shape, timeStamp: start + index * gap });
  });
  return steps;
}

const repeat = (times: number, shape: Shape): Shape[] => Array.from({ length: times }, () => shape);

const linuxNotchUp: Shape = { deltaY: -120, wheelDeltaY: 120 };
const linuxNotchDown: Shape = { deltaY: 120, wheelDeltaY: -120 };
const windowsNotchDown: Shape = { deltaY: 100, wheelDeltaY: -120 };
/** One eighth of a notch, as a high-resolution wheel sends it. */
const smoothEighthUp: Shape = { deltaY: -15, wheelDeltaY: 15 };

describe('wheel zoom', () => {
  it('takes one step per notch of a plain wheel', () => {
    const count = wheelZoomCounter();
    expect(count({ deltaMode: 0, ...linuxNotchUp, timeStamp: 0 })).toBe(1);
    expect(count({ deltaMode: 0, ...linuxNotchDown, timeStamp: 400 })).toBe(-1);
    expect(turn(wheelZoomCounter(), repeat(5, windowsNotchDown), 300)).toBe(-5);
  });

  it('keeps every notch of a plain wheel turned fast', () => {
    expect(turn(wheelZoomCounter(), repeat(6, linuxNotchUp), 25)).toBe(6);
    expect(turn(wheelZoomCounter(), repeat(6, windowsNotchDown), 25)).toBe(-6);
  });

  it('takes one step per notch of a smooth wheel, not one per event', () => {
    // Three notches in one go: 24 events.
    expect(turn(wheelZoomCounter(), repeat(24, smoothEighthUp), 8)).toBe(3);
    // And one at a time.
    const count = wheelZoomCounter();
    expect(turn(count, repeat(8, smoothEighthUp), 8, 1000)).toBe(1);
    expect(turn(count, repeat(8, smoothEighthUp), 8, 2000)).toBe(1);
    expect(turn(count, repeat(8, { deltaY: 15, wheelDeltaY: -15 }), 8, 3000)).toBe(-1);
  });

  it('counts a quarter-notch wheel on Windows the same way', () => {
    expect(turn(wheelZoomCounter(), repeat(12, { deltaY: 25, wheelDeltaY: -30 }), 10)).toBe(-3);
  });

  it('still steps for a smoothed notch that adds up to less than a whole one', () => {
    expect(turn(wheelZoomCounter(), repeat(10, { deltaY: -9, wheelDeltaY: 11 }), 10)).toBe(1);
  });

  it('takes a touchpad swipe by its length', () => {
    // 300 px in 25 events: three steps where there were 25.
    expect(turn(wheelZoomCounter(), repeat(25, { deltaY: 12, wheelDeltaY: -12 }), 12)).toBe(-3);
    // A light brush is a single step.
    expect(turn(wheelZoomCounter(), repeat(3, { deltaY: -4, wheelDeltaY: 4 }), 12)).toBe(1);
  });

  it('takes a pinch by how far the fingers moved', () => {
    // A pinch to double the size: 29 events, each claiming a whole notch.
    const pinchOut = repeat(29, { deltaY: (-100 * Math.LN2) / 29, wheelDeltaY: 120 });
    expect(turn(wheelZoomCounter(), pinchOut, 12)).toBe(7);
    const pinchIn = repeat(29, { deltaY: (100 * Math.LN2) / 29, wheelDeltaY: -120 });
    expect(turn(wheelZoomCounter(), pinchIn, 12)).toBe(-7);
  });

  it('takes one step at most per event', () => {
    // Three notches reported at once, then a flick that scrolls far per frame.
    expect(turn(wheelZoomCounter(), [{ deltaY: -360, wheelDeltaY: 360 }], 10)).toBe(1);
    expect(turn(wheelZoomCounter(), repeat(4, { deltaY: 500, wheelDeltaY: -500 }), 16)).toBe(-4);
  });

  it('drops part of a notch when the wheel turns back', () => {
    const count = wheelZoomCounter();
    // A step at once, then seven eighths of the next notch.
    expect(turn(count, repeat(8, smoothEighthUp), 8, 1000)).toBe(1);
    // Back before the pause is over: a whole notch the other way for one step.
    const back = repeat(8, { deltaY: 15, wheelDeltaY: -15 });
    expect(turn(count, back.slice(0, 7), 8, 1070)).toBe(0);
    expect(turn(count, back.slice(7), 8, 1126)).toBe(-1);
  });

  it('drops part of a notch after a pause', () => {
    const count = wheelZoomCounter();
    expect(turn(count, repeat(7, smoothEighthUp), 8, 1000)).toBe(1);
    // Six eighths are left; the next notch is one step, not two.
    expect(turn(count, repeat(8, smoothEighthUp), 8, 5000)).toBe(1);
  });

  it('steps for each slow click of a wheel on a Mac', () => {
    // macOS reports a tenth of a notch for a click of a wheel turned slowly.
    expect(turn(wheelZoomCounter(), repeat(4, { deltaY: 4.000244140625, wheelDeltaY: -12 }), 250)).toBe(-4);
  });

  it('counts lines, pages and pixels where there is no legacy delta', () => {
    expect(turn(wheelZoomCounter(), repeat(3, { deltaY: 3, deltaMode: 1 }), 40)).toBe(-3);
    expect(turn(wheelZoomCounter(), repeat(3, { deltaY: -1, deltaMode: 2 }), 40)).toBe(3);
    expect(turn(wheelZoomCounter(), repeat(3, { deltaY: 100 }), 40)).toBe(-3);
    // A touchpad there: 300 px.
    expect(turn(wheelZoomCounter(), repeat(30, { deltaY: -10 }), 12)).toBe(3);
  });

  it('counts a page-scrolling wheel by its pages, not as a pinch', () => {
    // Windows set to scroll a screen per notch: `deltaY` 1 beside a whole notch.
    expect(turn(wheelZoomCounter(), repeat(3, { deltaY: 1, deltaMode: 2, wheelDeltaY: -120 }), 40)).toBe(-3);
  });

  it('ignores an event that turned nothing', () => {
    const count = wheelZoomCounter();
    expect(count({ deltaY: 0, deltaMode: 0, wheelDeltaY: 0, timeStamp: 0 })).toBe(0);
    expect(count({ deltaY: Number.NaN, deltaMode: 0, timeStamp: 10 })).toBe(0);
  });

  it('keeps the count of each terminal apart', () => {
    const first = wheelZoomCounter();
    const second = wheelZoomCounter();
    expect(turn(first, repeat(7, smoothEighthUp), 8)).toBe(1);
    // Seven eighths in the first terminal are nothing to the second.
    expect(turn(second, repeat(1, smoothEighthUp), 8, 1056)).toBe(1);
    expect(turn(second, repeat(6, smoothEighthUp), 8, 1064)).toBe(0);
  });
});
