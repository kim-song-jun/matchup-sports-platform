import { describe, expect, it } from 'vitest';
import { findWebAddresses, parseWebAddress } from './web-address';

describe('findWebAddresses', () => {
  it('reports where each address starts, as typed and without trailing punctuation, in order', () => {
    const text = '가 https://a.example/x?y=1). 나 alpha.teameet.co.kr/m?z#h, 다teameet.co.kr에서';
    const found = findWebAddresses(text);

    expect(found).toEqual([
      { start: 2, text: 'https://a.example/x?y=1', bare: false },
      { start: text.indexOf('alpha.'), text: 'alpha.teameet.co.kr/m?z#h', bare: true },
      { start: text.indexOf('teameet.co.kr에서'), text: 'teameet.co.kr', bare: true },
    ]);
    for (const { start, text: address } of found) expect(text.slice(start, start + address.length)).toBe(address);
  });

  it('finds nothing in text without an address or with a teameet host that belongs to another name', () => {
    for (const text of ['', '내일 7시', 'me@teameet.co.kr', 'x.teameet.co.kr/a', 'teameet.co.kr.evil.com', 'teameet.com/a', '//teameet.co.kr/a']) {
      expect(findWebAddresses(text)).toEqual([]);
    }
  });
});

describe('parseWebAddress', () => {
  it('reads a scheme-less address as https and leaves an absolute one as it is', () => {
    expect(parseWebAddress({ text: 'teameet.co.kr/a?b', bare: true })?.href).toBe('https://teameet.co.kr/a?b');
    expect(parseWebAddress({ text: 'http://a.example:81/x', bare: false })?.origin).toBe('http://a.example:81');
  });

  it('returns null for what does not parse', () => {
    expect(parseWebAddress({ text: 'https://exa%mple.com', bare: false })).toBeNull();
    expect(parseWebAddress({ text: 'teameet.co.kr:99999/x', bare: true })).toBeNull();
  });
});
