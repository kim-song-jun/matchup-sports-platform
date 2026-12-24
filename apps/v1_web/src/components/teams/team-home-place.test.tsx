import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TeamActivitySection } from './team-detail-profile';
import { TeamHomePlaceField } from './team-home-place-field';
import { teamTextLimitErrors } from './teams.limits';

vi.mock('@/hooks/use-v1-api', () => ({
  useV1PlaceSearch: () => ({ data: undefined, isFetching: false, isError: false, hasNextPage: false }),
  useV1PublicKakaoMapsKey: () => ({ data: undefined }),
}));

const rows = { schedule: '', types: '', region: '서울 송파구', area: '' };
const picked = { name: '송파 풋살파크', address: '서울 송파구 올림픽로 25', latitude: 37.5, longitude: 127.1, provider: 'kakao' as const, providerPlaceId: '1' };

describe('홈구장', () => {
  it('좌표가 있는 구장만 카카오맵 링크를 단다', () => {
    const { rerender } = render(<TeamActivitySection rows={{ ...rows, homePlace: picked }} />);
    expect(screen.getByRole('link', { name: '송파 풋살파크 카카오맵에서 보기' }).getAttribute('href')).toContain('map.kakao.com/link/map/');
    expect(screen.getByText(picked.address)).toBeInTheDocument();

    rerender(<TeamActivitySection rows={{ ...rows, homePlace: { ...picked, latitude: null, longitude: null } }} />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('정하지 않았으면 미정으로 보여 준다', () => {
    render(<TeamActivitySection rows={{ ...rows, homePlace: null }} />);
    expect(screen.getByText('미정')).toBeInTheDocument();
  });

  it('고르지 않은 검색어가 남아 있으면 저장을 막는다', () => {
    const team = { name: '팀', description: '', activityMemo: '' };
    expect(teamTextLimitErrors({ ...team, homePlacePendingText: '송파' }).homePlace).toBeTruthy();
    expect(teamTextLimitErrors(team).homePlace).toBeUndefined();
  });

  it('직접 입력한 구장을 지울 수 있다', () => {
    const onFieldChange = vi.fn();
    const team = { homePlace: { kind: 'manual' as const, name: '동네 운동장', address: null } };
    render(<TeamHomePlaceField team={team as never} form={{ onFieldChange } as never} />);
    fireEvent.click(screen.getByRole('button', { name: '홈구장 삭제' }));
    expect(onFieldChange).toHaveBeenCalledWith('homePlace', null);
  });
});
