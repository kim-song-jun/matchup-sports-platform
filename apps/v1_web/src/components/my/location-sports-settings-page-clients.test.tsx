import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LocationSettingsPageClient } from './location-settings-page-client';
import { SportsSettingsPageClient } from './sports-settings-page-client';

const hooks = vi.hoisted(() => ({
  profile: vi.fn(),
  regions: vi.fn(),
  sports: vi.fn(),
  resolveLocation: vi.fn(),
  updateRegion: vi.fn(),
  updatePreferences: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/my/settings/location',
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return {
    ...actual,
    useV1Profile: hooks.profile,
    useV1MasterRegions: hooks.regions,
    useV1MasterSports: hooks.sports,
    useV1ResolveLocation: hooks.resolveLocation,
    useV1UpdateMyRegion: hooks.updateRegion,
    useV1UpdateMyPreferences: hooks.updatePreferences,
  };
});

function renderWithClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  hooks.profile.mockReturnValue({ data: { userId: 'u-1', regionName: '서울 강남구', sports: [], regions: [] } });
  hooks.regions.mockReturnValue({ data: [] });
  hooks.sports.mockReturnValue({ data: [] });
  hooks.resolveLocation.mockReturnValue({ mutate: vi.fn(), isPending: false });
  hooks.updateRegion.mockReturnValue({ mutate: vi.fn(), isPending: false });
  hooks.updatePreferences.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
});

describe('위치 및 활동 지역 문구', () => {
  const NOTICE = '버튼을 누르면 현재 좌표를 지역 확인 목적으로 팀밋 서버와 카카오에 1회 전송해요.';

  it('좌표 고지는 한 줄 요약만 보이고, ⓘ 를 누르면 보낸다·저장 안 한다는 원래 고지가 펼쳐진다', () => {
    renderWithClient(<LocationSettingsPageClient />);

    expect(screen.getByText('좌표는 한 번만 보내고 저장하지 않아요')).toBeInTheDocument();
    // 위치 좌표를 밖으로 보낸다는 고지는 사라지지 않는다 -- 접혀 있을 뿐이다.
    expect(screen.queryByText(new RegExp(NOTICE))).not.toBeInTheDocument();

    const info = screen.getByRole('button', { name: '자세히 보기' });
    expect(info).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(info);

    expect(info).toHaveAttribute('aria-expanded', 'true');
    const body = screen.getByText(new RegExp(NOTICE));
    expect(body).toHaveTextContent('팀밋 서버와 카카오에 1회 전송해요. 좌표 자체는 저장하지 않아요.');
  });

  it('현재 활동 지역 아래는 쓰임새를 한 줄로만 말한다', () => {
    renderWithClient(<LocationSettingsPageClient />);

    expect(screen.getByText('팀 찾기·만들기에 쓰여요.')).toBeInTheDocument();
    expect(screen.queryByText(/필터의 '내 지역'/)).not.toBeInTheDocument();
  });

  it('지역을 고르기 전 파란 상자는 제목만 두고, 위 카드가 이미 하는 말은 되풀이하지 않는다', () => {
    const { container } = renderWithClient(<LocationSettingsPageClient />);

    expect(screen.getByText('지역을 선택해 주세요')).toBeInTheDocument();
    expect(screen.queryByText('현재 위치를 한 번 확인해 활동 지역으로 설정해요.')).not.toBeInTheDocument();
    const tint = container.querySelector('.tm-on-tint');
    expect(tint?.querySelector('.tm-text-caption')).toBeNull();
  });

  it('지역을 직접 고르면 파란 상자에 저장 안내가 다시 나온다', () => {
    hooks.regions.mockReturnValue({
      data: [
        { id: 'p-1', name: '서울', parentId: null, level: 1 },
        { id: 'r-1', name: '강남구', parentId: 'p-1', level: 2 },
      ],
    });
    const { container } = renderWithClient(<LocationSettingsPageClient />);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'r-1' } });

    const tint = container.querySelector<HTMLElement>('.tm-on-tint');
    expect(tint).not.toBeNull();
    expect(within(tint as HTMLElement).getByText('서울 강남구')).toBeInTheDocument();
    expect(within(tint as HTMLElement).getByText(/선택한 지역을 저장하면/)).toBeInTheDocument();
  });
});

describe('운동 정보 문구', () => {
  it('종목 제목 아래 설명 줄을 두지 않고, 활동 지역은 최대 2개라는 제한만 말한다', () => {
    renderWithClient(<SportsSettingsPageClient />);

    expect(screen.getByText('운동 종목')).toBeInTheDocument();
    expect(screen.queryByText(/매치 추천과 모집 조건에 쓸 종목/)).not.toBeInTheDocument();
    expect(screen.getByText('최대 2개까지 골라요.')).toBeInTheDocument();
    expect(screen.queryByText(/나눠 관리해요/)).not.toBeInTheDocument();
  });

  it('저장 버튼이 하는 일을 되풀이하는 설명 줄은 두지 않는다', () => {
    const { container } = renderWithClient(<SportsSettingsPageClient />);

    expect(screen.getByText('운동 정보만 별도로 저장돼요.')).toBeInTheDocument();
    expect(screen.queryByText(/종목 태그와 추천 기준에 바로 반영돼요/)).not.toBeInTheDocument();
    expect(container.querySelector('.tm-on-tint .tm-text-caption')).toBeNull();
  });
});
