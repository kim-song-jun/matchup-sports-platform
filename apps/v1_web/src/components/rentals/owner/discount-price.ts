/** 할인 표의 금액. 서버의 견적(`quotePrice`)과 같은 규칙이다: 내림, 가장 낮은 가격은 기본가를 넘지 않는다. */
export function discountedPrice(base: number, percent: number, minPrice: number): { amount: number; floored: boolean } {
  if (!percent) return { amount: base, floored: false };
  const floor = Math.min(minPrice, base);
  const raw = Math.floor((base * (100 - percent)) / 100);
  return { amount: Math.max(floor, raw), floored: floor > raw };
}
