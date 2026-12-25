import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeamMatchCreatePageView } from './team-matches-page';
import type { TeamMatchCreateViewModel } from './team-matches.types';
import { getTeamMatchCreateViewModel } from './team-matches.view-model';

vi.mock('next/navigation', () => ({
  usePathname: () => '/team-matches/new/place-time',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(cleanup);

function renderPlaceTime(regions: NonNullable<TeamMatchCreateViewModel['form']>['regions']) {
  const base = getTeamMatchCreateViewModel('place-time');
  const form: NonNullable<TeamMatchCreateViewModel['form']> = {
    selectedTeamId: 'team-1', selectedSportId: 'sport-futsal', regionId: '', regions,
    onSelectTeam: vi.fn(), onSelectSport: vi.fn(), onRegionChange: vi.fn(),
    onFieldChange: vi.fn(), onBack: vi.fn(), onNext: vi.fn(), onSubmit: vi.fn(),
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><TeamMatchCreatePageView model={{ ...base, form }} /></QueryClientProvider>);
}

describe('팀매치 만들기 지역 칸 — 다른 칸과 같은 구조', () => {
  it.each([
    ['시/도 없이 구 목록만 있을 때', [{ id: 'r1', name: '강남구' }]],
    ['시/도가 있을 때', [{ id: 'r1', name: '강남구', shortName: '강남', parentName: '서울' }]],
  ])('%s: 칸이 블록이라 위 여백을 받는다', (_name, regions) => {
    renderPlaceTime(regions);

    const regionField = document.getElementById('field-regionId')?.closest('.tm-create-field');
    const dateField = screen.getByLabelText('날짜').closest('.tm-create-field');
    // <label> 로 감싸면 인라인이라 .tm-create-field 의 위 여백이 먹히지 않아 위 줄에 바싹 붙는다.
    expect(regionField?.tagName).toBe('DIV');
    expect(regionField?.tagName).toBe(dateField?.tagName);
  });

  it('시/도 없이 구 목록만 있을 때는 라벨이 구 선택 칸의 이름이고 칸 전체를 감싸지 않는다', () => {
    renderPlaceTime([{ id: 'r1', name: '강남구' }]);

    const select = screen.getByLabelText('지역');
    expect(select).toBe(document.getElementById('field-regionId'));
    const label = screen.getByText('지역', { selector: 'label' });
    expect(label).toHaveAttribute('for', 'field-regionId');
    expect(label.contains(select)).toBe(false);
  });
});
