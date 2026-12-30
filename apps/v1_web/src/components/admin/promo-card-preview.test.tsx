import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PromoHomePreview, PromoListPreview, type PromoPreviewFields } from './promo-card-preview';

const fields: PromoPreviewFields = {
  title: '', subtitle: '', badgeText: '', imageUrl: '/uploads/2026/11/promo.webp',
  dateText: '', teamsText: '', locationText: '', prizeText: '',
};
const fallback = { title: '한강컵', venue: '여의도 풋살장' };
const written = { ...fields, subtitle: '도심 풋살', dateText: '1월 6일', teamsText: '24팀', locationText: '영등포구', prizeText: '상금 50만원' };

const texts = (node: React.ReactElement) => {
  const banner = render(node).container.querySelector('.tm-home-promo')!;
  return [...banner.children].filter((child) => !child.matches('.tm-home-promo-image')).map((child) => child.textContent);
};
const image = (node: React.ReactElement) => render(node).container.querySelector<HTMLElement>('.tm-home-promo-image')?.style.backgroundImage;

describe('홍보 배너 미리보기', () => {
  it('홈은 날짜만 보여 주고, 비어 있으면 장소가 나온다', () => {
    expect(texts(<PromoHomePreview fields={written} fallback={fallback} />)).toEqual(['참가팀 모집 중', '한강컵', '1월 6일']);
    expect(texts(<PromoHomePreview fields={fields} fallback={fallback} />)).toEqual(['참가팀 모집 중', '한강컵', '여의도 풋살장']);
  });

  it('목록은 네 문구를 잇고, 모두 비어 있을 때만 소개 문구가 나온다', () => {
    expect(texts(<PromoListPreview fields={written} fallback={fallback} />)).toEqual(['추천 대회', '한강컵', '1월 6일 · 24팀 · 영등포구 · 상금 50만원']);
    expect(texts(<PromoListPreview fields={{ ...fields, subtitle: '도심 풋살' }} fallback={fallback} />)).toEqual(['추천 대회', '한강컵', '도심 풋살']);
    expect(texts(<PromoListPreview fields={fields} fallback={fallback} />)).toEqual(['추천 대회', '한강컵']);
  });

  it('올린 이미지는 최적화기를 거치고, 이미지가 없으면 그리지 않는다', () => {
    expect(image(<PromoListPreview fields={fields} fallback={fallback} />)).toContain('/_next/image?url=%2Fuploads%2F2026%2F11%2Fpromo.webp');
    expect(image(<PromoHomePreview fields={{ ...fields, imageUrl: '' }} fallback={fallback} />)).toBeUndefined();
  });
});
