import { describe, expect, it } from 'vitest';
import {
  CHAT_NEAR_BOTTOM_PX,
  anchoredScrollTop,
  arrivedSince,
  countPrepended,
  firstVisibleIndex,
  isNearBottom,
} from './chat-thread-scroll';

describe('anchoredScrollTop', () => {
  it('moves the scroll position by exactly how far the anchor moved, so the bubble in view stays put', () => {
    // 50 older messages (2,400px) were put above the bubble that sat 120px below the top.
    expect(anchoredScrollTop(30, 120, 2520)).toBe(2430);
    // A row above it got shorter (loading row → beginning notice).
    expect(anchoredScrollTop(500, 40, 26)).toBe(486);
    expect(anchoredScrollTop(500, 40, 40)).toBe(500);
  });

  it('never goes above the top', () => {
    expect(anchoredScrollTop(10, 100, 20)).toBe(0);
  });
});

describe('firstVisibleIndex', () => {
  // Items of 100px; the thread is scrolled so the visible top is at 250px of content.
  const edges = (scrollTop: number) => (index: number) => ({ top: index * 100 - scrollTop, bottom: (index + 1) * 100 - scrollTop });

  it('finds the first item whose bottom is still below the top edge', () => {
    expect(firstVisibleIndex(10, edges(250))).toBe(2);
    expect(firstVisibleIndex(10, edges(0))).toBe(0);
    // Exactly at an item boundary the item above is gone.
    expect(firstVisibleIndex(10, edges(300))).toBe(3);
  });

  it('reads only a logarithmic number of items', () => {
    let reads = 0;
    const counted = (index: number) => {
      reads += 1;
      return edges(25_000)(index);
    };
    expect(firstVisibleIndex(1000, counted)).toBe(250);
    expect(reads).toBeLessThanOrEqual(11);
  });

  it('is -1 when everything is above the top or there is nothing', () => {
    expect(firstVisibleIndex(3, edges(1000))).toBe(-1);
    expect(firstVisibleIndex(0, edges(0))).toBe(-1);
  });
});

describe('isNearBottom', () => {
  it(`counts the last ${CHAT_NEAR_BOTTOM_PX}px as the bottom`, () => {
    expect(isNearBottom({ scrollTop: 1000 - 400 - CHAT_NEAR_BOTTOM_PX, scrollHeight: 1000, clientHeight: 400 })).toBe(true);
    expect(isNearBottom({ scrollTop: 1000 - 400 - CHAT_NEAR_BOTTOM_PX - 1, scrollHeight: 1000, clientHeight: 400 })).toBe(false);
  });
});

describe('countPrepended / arrivedSince', () => {
  const items = ['o1', 'o2', 'a', 'b', 'n1', 'pending', 'n2'].map((id) => ({ id }));

  it('counts the items now above the previous first one as loaded history', () => {
    expect(countPrepended('a', items.map((item) => item.id))).toBe(2);
    expect(countPrepended(null, ['a'])).toBe(0);
    expect(countPrepended('gone', ['a'])).toBe(0);
  });

  it('finds new items below the previous first one, also those landing before a pending bubble', () => {
    const previous = new Set(['a', 'b', 'pending']);
    expect(arrivedSince(previous, 'a', items).map((item) => item.id)).toEqual(['n1', 'n2']);
    // Prepended history is not "new".
    expect(arrivedSince(previous, 'a', items).some((item) => item.id.startsWith('o'))).toBe(false);
    expect(arrivedSince(new Set(), null, items)).toEqual([]);
  });
});
