import { describe, expect, it } from 'vitest';
import { neighbourKey, rangeOf } from '../../../client/src/components/hosts/host-navigation.js';

const keys = ['a', 'b', 'c', 'd', 'e'];

describe('keyboard navigation in the hosts tab', () => {
  it('selects an inclusive range in display order and handles removed endpoints', () => {
    expect([...rangeOf(keys, 'd', 'b')]).toEqual(['b', 'c', 'd']);
    expect([...rangeOf(keys, 'missing', 'd')]).toEqual(['d']);
    expect([...rangeOf(keys, 'b', 'missing')]).toEqual([]);
  });

  it('walks a table vertically without taking the left and right keys', () => {
    const move = (pressed: string, key: string) => neighbourKey(pressed, key, keys, new Map(), 'table');
    expect(move('ArrowDown', 'd')).toBe('e');
    expect(move('ArrowDown', 'e')).toBe('e');
    expect(move('ArrowUp', 'a')).toBe('a');
    expect(move('ArrowRight', 'b')).toBeUndefined();
    expect(move('Home', 'e')).toBe('a');
    expect(move('End', 'b')).toBe('e');
  });

  it('keeps to the nearest column in the next row of cards, including a partial row', () => {
    const cards = new Map(keys.map((key, index) => [key, {
      getBoundingClientRect: () => ({ top: Math.floor(index / 2) * 55, left: (index % 2) * 105, width: 100 }),
    } as HTMLElement]));
    expect(neighbourKey('ArrowDown', 'b', keys, cards, 'cards')).toBe('d');
    expect(neighbourKey('ArrowDown', 'd', keys, cards, 'cards')).toBe('e');
    expect(neighbourKey('ArrowUp', 'e', keys, cards, 'cards')).toBe('c');
    expect(neighbourKey('ArrowRight', 'b', keys, cards, 'cards')).toBe('c');
  });
});
