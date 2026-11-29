import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { describe, expect, it } from 'vitest';
import {
  configuredIndexNowKey,
  INDEXNOW_KEY_FILE_DESTINATION,
  INDEXNOW_KEY_FILE_SOURCE,
} from './indexnow-key';

const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

describe('configuredIndexNowKey', () => {
  it('규칙에 맞는 키는 앞뒤 공백을 떼고 돌려준다', () => {
    expect(configuredIndexNowKey({ INDEXNOW_KEY: `  ${KEY}\n` })).toBe(KEY);
  });

  it.each([
    ['설정이 없으면', undefined],
    ['빈 값이면', '   '],
    ['8자보다 짧으면', 'abc1234'],
    ['128자를 넘으면', 'a'.repeat(129)],
    ['허용되지 않는 글자가 있으면', 'abcd1234/../x'],
  ])('%s null 이다(키 파일을 열지 않는다)', (_name, value) => {
    expect(configuredIndexNowKey({ INDEXNOW_KEY: value })).toBeNull();
  });
});

// 이 규칙은 next.config.ts 의 rewrites() 가 그대로 쓴다. rewrite 를 맞추는 Next 의 매처(getPathMatch)로 어떤 주소가 걸리는지 고정한다.
describe('INDEXNOW_KEY_FILE_SOURCE', () => {
  const matcher = getPathMatch(INDEXNOW_KEY_FILE_SOURCE);

  it('루트의 키 모양 .txt 만 키 라우트로 넘긴다', () => {
    expect(matcher(`/${KEY}.txt`)).toEqual({ indexNowKey: KEY });
    expect(INDEXNOW_KEY_FILE_DESTINATION).toBe('/indexnow/:indexNowKey');
  });

  it.each(['/llms.txt', '/llms-full.txt', '/robots.txt', '/abc.txt', `/nested/${KEY}.txt`, `/${KEY}.html`, `/${KEY}`, '/a b c d e f g h.txt'])(
    '%s 는 걸리지 않는다',
    (path) => {
      expect(matcher(path)).toBe(false);
    },
  );
});
