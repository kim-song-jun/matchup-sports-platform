/**
 * 루트 레이아웃 template 이 이미 「| 팀밋」 을 붙이므로, 하위 제목이 꼬리를 또 달면 탭 제목에 상호가 두 번 나온다.
 * 레이아웃은 셸 컴포넌트 전체를 끌고 와서 첫 import 가 병렬 실행 중엔 5초를 넘길 수 있다.
 */
import type { Metadata } from 'next';
import { describe, expect, it } from 'vitest';

/** Next 가 탭에 쓰는 제목 — 문자열이면 루트 template 의 %s 에 끼우고, `absolute` 는 template 을 건너뛴다. */
async function renderedTitle(title: Metadata['title']): Promise<string> {
  const rootTitle = (await import('./layout')).metadata.title as { template: string };
  if (typeof title === 'string') return rootTitle.template.replace('%s', title);
  return (title as { absolute: string }).absolute;
}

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

  it.each([
    ['랜딩', () => import('./landing/page'), '팀밋 — 축구·풋살 매치, 팀 찾기와 대회'],
    ['루트', () => import('./page'), 'Teameet'],
  ])('제목에 상호가 이미 있는 %s 페이지는 꼬리 없이 그 제목 그대로 나온다', async (_name, load, expected) => {
    const { metadata } = await load();

    await expect(renderedTitle(metadata.title)).resolves.toBe(expected);
  });

  it.each([
    ['FAQ', () => import('./faq/page'), '자주 묻는 질문 | 팀밋'],
    ['팀 찾기', () => import('./teams/page'), '지역별 풋살·축구 등 스포츠 팀 찾기 | 팀밋'],
  ])('상호가 없는 일반 페이지 %s 는 여전히 「| 팀밋」 꼬리가 붙는다', async (_name, load, expected) => {
    const { metadata } = await load();

    await expect(renderedTitle(metadata.title)).resolves.toBe(expected);
  });
});
