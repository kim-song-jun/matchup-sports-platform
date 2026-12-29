import { describe, expect, it } from 'vitest';
import { discountedPrice } from './discount-price';

describe('할인 표 금액', () => {
  it('내림하고, 가장 낮은 가격 밑으로는 내리지 않는다', () => {
    expect(discountedPrice(120000, 30, 0)).toEqual({ amount: 84000, floored: false });
    expect(discountedPrice(120000, 30, 90000)).toEqual({ amount: 90000, floored: true });
    expect(discountedPrice(50000, 30, 90000)).toEqual({ amount: 50000, floored: true });
    expect(discountedPrice(120000, 0, 90000)).toEqual({ amount: 120000, floored: false });
  });
});
