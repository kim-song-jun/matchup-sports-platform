import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ListRegionNotice } from './list-region-notice';

const withLink = { text: '내 지역 팀 매치를 먼저 보려면', link: { label: '지역 설정', href: '/my/settings/location' } };

beforeEach(() => {
  window.history.replaceState(null, '', '/team-matches?sport=futsal');
});
afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('ListRegionNotice — 지역 설정 링크', () => {
  it('필터가 붙은 목록에서도 "지역 설정" 링크는 출처 꼬리 없이 설정 화면 주소 그대로다', () => {
    render(<ListRegionNotice notice={withLink} />);
    expect(screen.getByRole('link', { name: '지역 설정' })).toHaveAttribute('href', '/my/settings/location');
  });

  it('저장한 활동 지역을 쓰는 안내(링크 없음)에는 링크를 내지 않는다', () => {
    render(<ListRegionNotice notice={{ text: '내 활동 지역(서울)의 팀 매치를 먼저 보여 줘요' }} />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
