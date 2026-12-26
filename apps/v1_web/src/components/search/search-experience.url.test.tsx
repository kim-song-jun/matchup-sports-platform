import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchExperience } from './search-experience';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
const analytics = vi.hoisted(() => ({ trackEvent: vi.fn() }));
const recordSearch = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/lib/analytics', () => ({ trackEvent: analytics.trackEvent }));
vi.mock('@/hooks/use-v1-api', () => {
  const list = () => ({ data: { items: [] }, isLoading: false, isError: false });
  return {
    useV1RecentSearches: () => ({ data: { items: [] }, isLoading: false }),
    useV1RecordSearch: () => ({ mutate: recordSearch }),
    useV1Tournaments: list,
    useV1Matches: ({ query }: { query: string }) => ({
      data: { items: query ? [1, 2, 3, 4].map((n) => ({ id: `${query}-${n}`, title: `${query} 경기 ${n}` })) : [] },
      isLoading: false,
      isError: false,
    }),
    useV1TeamMatches: list,
    useV1Teams: list,
    useV1LeagueMatches: list,
  };
});

// 화면이 그대로 있는 채 주소만 바뀌는 상황(상단 검색 아이콘, 뒤로·앞으로 가기, 링크)
function open(url: string) {
  window.history.replaceState({}, '', url);
  const view = render(<SearchExperience />);
  return (nextUrl: string) => {
    window.history.replaceState({}, '', nextUrl);
    view.rerender(<SearchExperience />);
  };
}

const input = () => screen.getByLabelText('검색어');
const card = (title: string) => screen.queryByRole('button', { name: new RegExp(title) });
const submit = (value: string) => {
  fireEvent.change(input(), { target: { value } });
  fireEvent.submit(input().closest('form')!);
};
const sources = () => analytics.trackEvent.mock.calls.map(([, params]) => params.search_source);

describe('SearchExperience 주소 따라가기', () => {
  beforeEach(() => vi.clearAllMocks());

  it('바깥에서 다른 검색어 주소가 되면 입력칸·결과·펼침을 그 검색어에 맞춘다', () => {
    const navigate = open('/search?q=화성');
    fireEvent.click(screen.getByRole('button', { name: '매치 1개 더 보기' }));

    navigate('/search?q=수원');

    expect(input()).toHaveValue('수원');
    expect(card('수원 경기 1')).toBeInTheDocument();
    expect(card('화성 경기 1')).not.toBeInTheDocument();
    expect(card('수원 경기 4')).not.toBeInTheDocument();
    expect(sources()).toEqual(['url', 'url']);
    expect(recordSearch).not.toHaveBeenCalled();
  });

  it('검색어 없는 주소가 되면 처음 화면을 보이고, 같은 검색어로 돌아오면 다시 기록한다', () => {
    const navigate = open('/search?q=화성');

    navigate('/search');
    expect(input()).toHaveValue('');
    expect(screen.getByText('무엇을 찾고 있나요?')).toBeInTheDocument();
    expect(card('화성 경기 1')).not.toBeInTheDocument();

    navigate('/search?q=화성');
    expect(card('화성 경기 1')).toBeInTheDocument();
    expect(sources()).toEqual(['url', 'url']);
  });

  it('화면 안에서 다른 말을 찾은 뒤 앞 주소로 돌아가면 앞 검색어의 결과를 보인다', () => {
    const navigate = open('/search?q=화성');
    submit('수원');
    navigate('/search?q=수원');

    navigate('/search?q=화성');

    expect(input()).toHaveValue('화성');
    expect(card('화성 경기 1')).toBeInTheDocument();
    expect(card('수원 경기 1')).not.toBeInTheDocument();
    expect(sources()).toEqual(['url', 'typed', 'url']);
  });

  it('제출한 검색어의 주소가 뒤따라 와도 입력 중인 글자·펼침·포커스를 그대로 둔다', () => {
    const navigate = open('/search?q=화성');
    submit('수원');
    fireEvent.click(screen.getByRole('button', { name: '매치 1개 더 보기' }));
    input().focus();
    fireEvent.change(input(), { target: { value: '수원 풋살' } });

    navigate('/search?q=수원');

    expect(input()).toHaveValue('수원 풋살');
    expect(input()).toHaveFocus();
    expect(card('수원 경기 4')).toBeInTheDocument();
    expect(sources()).toEqual(['url', 'typed']);
    expect(recordSearch).toHaveBeenCalledTimes(1);
  });

  it('주소가 그대로면 다시 그려도 입력 중인 글자를 지우지 않는다', () => {
    const navigate = open('/search?q=화성');
    fireEvent.change(input(), { target: { value: '화성 풋' } });

    navigate('/search?q=화성');

    expect(input()).toHaveValue('화성 풋');
  });
});
