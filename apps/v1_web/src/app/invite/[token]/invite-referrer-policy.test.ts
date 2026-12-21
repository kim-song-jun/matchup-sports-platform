import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../../../next.config';

// 토큰은 주소 경로에 있다. 다른 origin 으로 나가는 요청에 경로가 실리는 정책이 걸리면 그 서버가 토큰을 받는다.
const NEVER_SENDS_PATH_CROSS_ORIGIN = ['no-referrer', 'same-origin', 'origin', 'strict-origin', 'strict-origin-when-cross-origin'];

describe('초대 링크 페이지의 Referrer-Policy', () => {
  it('어떤 헤더 규칙이 덧씌워도 다른 origin 에는 경로를 보내지 않는 정책이다', async () => {
    const entries = await nextConfig.headers!();
    // 같은 키의 헤더 규칙이 여럿 맞으면 Next 는 나중 규칙을 적용한다.
    const policy = entries
      .filter((entry) => getPathMatch(entry.source)('/invite/tok-abc'))
      .flatMap((entry) => entry.headers)
      .filter((header) => header.key === 'Referrer-Policy')
      .map((header) => header.value)
      .at(-1);

    expect(policy).toBeDefined();
    expect(NEVER_SENDS_PATH_CROSS_ORIGIN).toContain(policy);
  });
});
