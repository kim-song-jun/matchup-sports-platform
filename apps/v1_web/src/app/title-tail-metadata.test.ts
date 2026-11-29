/**
 * 루트 레이아웃 template 이 이미 「| 팀밋」 을 붙이므로, 하위 제목이 꼬리를 또 달면 탭 제목에 상호가 두 번 나온다.
 * 레이아웃은 셸 컴포넌트 전체를 끌고 와서 첫 import 가 병렬 실행 중엔 5초를 넘길 수 있다.
 */
import { describe, expect, it } from 'vitest';

describe('제목 꼬리', { timeout: 30_000 }, () => {
  it('대회 하위 라우트의 제목 template 도 한글 상호 꼬리를 쓴다', async () => {
    const { metadata } = await import('./tournaments/layout');

    expect(metadata.title).toMatchObject({ default: '스포츠 대회', template: '%s | 팀밋' });
  });

  it.each([
    ['구장 담당자 경기 콘솔 체험', () => import('./field-console-demo/page')],
    ['대회 관리 체험', () => import('./tournament-ops-demo/layout')],
  ])('체험 화면 %s 는 template 이 붙일 꼬리를 제목에 미리 달지 않는다', async (title, load) => {
    const { metadata } = await load();

    expect(metadata.title).toBe(title);
  });
});
