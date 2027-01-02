import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { CompetitionDiscoveryControls, CompetitionSearchForm, useCompetitionSearch } from './competition-discovery-controls';

const trackEvent = vi.hoisted(() => vi.fn());
vi.mock('@/lib/analytics', () => ({ trackEvent }));
const navigation = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation, usePathname: () => '/tournaments', useSearchParams: () => new URLSearchParams() }));
const props = { filters: { kind: 'tournament' as const }, sports: [{ id: 'sport-1', label: '풋살' }], sheetOpen: false, total: 12, pending: false };
function Controls({ searchHidden = false, ...rest }: Omit<ComponentProps<typeof CompetitionDiscoveryControls>, 'search'> & { searchHidden?: boolean }) {
  const search = useCompetitionSearch(rest.filters);
  return <>{searchHidden ? null : <CompetitionSearchForm search={search} />}<CompetitionDiscoveryControls {...rest} search={search} /></>;
}
afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

describe('필터 선택·적용', () => {
  it('정렬 선택은 없고 총 건수와 필터만 보여 준다', () => {
    render(<Controls {...props} />);
    expect(screen.getByText('총 12개')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '필터 열기 — 현재 전체' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByText('정렬')).not.toBeInTheDocument();
  });
  it('필터 시트를 열고 닫을 때 현재 페이지를 유지한다', () => {
    const view = render(<Controls {...props} page={3} />);
    expect(screen.getByRole('link', { name: '필터 열기 — 현재 전체' })).toHaveAttribute('href', '/tournaments?kind=tournament&page=3&filter=1');
    view.rerender(<Controls {...props} page={3} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    expect(dialog.getByRole('link', { name: '닫기' })).toHaveAttribute('href', '/tournaments?kind=tournament&page=3');
    fireEvent.click(dialog.getByRole('button', { name: '적용' }));
    expect(navigation.replace).toHaveBeenCalledWith('/tournaments?kind=tournament', { scroll: false });
  });
  it('필터 칩은 종류를, 열기·초기화·적용은 각자의 클릭 라벨을 싣는다', () => {
    render(<Controls {...props} filters={{ kind: 'tournament', sportId: 'sport-1' }} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    const kindOf = (title: string) => [...dialog.getByRole('group', { name: title }).querySelectorAll('button')].map((button) => button.getAttribute('data-ga-option'));
    expect(kindOf('모집 상태').every((option) => option === 'status')).toBe(true);
    expect(dialog.queryByRole('group', { name: '종목' })).not.toBeInTheDocument();
    expect(dialog.queryByRole('group', { name: '기간' })).not.toBeInTheDocument();
    expect(kindOf('지역').every((option) => option === 'region')).toBe(true);
    expect(kindOf('성별 부문').every((option) => option === 'gender')).toBe(true);
    expect(kindOf('경기 방식').every((option) => option === 'format')).toBe(true);
    expect(kindOf('참가비').every((option) => option === 'fee')).toBe(true);
    expect(dialog.getByRole('button', { name: '초기화' })).toHaveAttribute('data-ga', 'filter_reset');
    expect(dialog.getByRole('button', { name: '적용' })).not.toHaveAttribute('data-ga');
    expect(screen.getAllByRole('link', { name: /필터 열기/ })[0]).toHaveAttribute('data-ga', 'filter_open');
  });
  it('적용은 금액 검증을 통과해 실제로 이동할 때만 기록한다', () => {
    window.history.replaceState(null, '', '/tournaments');
    render(<Controls {...props} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    fireEvent.change(dialog.getByLabelText('최소 금액(원)'), { target: { value: '5000' } });
    fireEvent.change(dialog.getByLabelText('최대 금액(원)'), { target: { value: '1000' } });
    fireEvent.click(dialog.getByRole('button', { name: '적용' }));
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(trackEvent).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('최대 금액(원)'), { target: { value: '9000' } });
    fireEvent.click(dialog.getByRole('button', { name: '적용' }));
    expect(navigation.replace).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith('ui_click', { screen: 'tournaments', control: 'filter_apply' });
  });
  it('닫기·적용 줄은 시트의 직계 자식이라 바닥에 고정되고 폼 밖에서도 제출한다', () => {
    render(<Controls {...props} sheetOpen />);
    const dialog = screen.getByRole('dialog', { name: '대회·리그 필터' });
    // globals.css 의 바닥 고정(sticky + 음수 margin)은 `.tm-filter-sheet > .tm-filter-actions` 에만 걸린다. 폼 안에 두면 스크롤 끝에서 시트 아래 패딩만큼 뜬다.
    const actions = dialog.querySelector<HTMLElement>(':scope > .tm-filter-actions');
    expect(actions).not.toBeNull();
    const form = dialog.querySelector('form');
    expect(form).not.toBeNull();
    expect(actions?.contains(form)).toBe(false);
    const submit = within(actions as HTMLElement).getByRole('button', { name: '적용' }) as HTMLButtonElement;
    expect(submit.form).toBe(form);
  });
  it('시트에서 고른 값은 적용을 누르기 전 URL에 적용하지 않는다', () => {
    render(<Controls {...props} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    fireEvent.click(dialog.getByRole('button', { name: '혼성' }));
    fireEvent.click(dialog.getByRole('button', { name: '경기' }));
    expect(navigation.replace).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: '적용' }));
    expect(navigation.replace).toHaveBeenCalledWith('/tournaments?kind=tournament&sido=%EA%B2%BD%EA%B8%B0&genderCategory=mixed', { scroll: false });
  });
  it.each(['league', 'all'] as const)('%s 시트는 성별 부문을 보여 주고 참가비·경기 방식은 노출하지 않으며 모집·진행 두 줄에서 상태를 하나만 고른다', (kind) => {
    render(<Controls {...props} filters={{ kind }} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    expect(within(dialog.getByRole('group', { name: '성별 부문' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['전체', '남성부', '여성부', '혼성']);
    expect(dialog.queryByText('참가비')).not.toBeInTheDocument();
    expect(dialog.queryByText('경기 방식')).not.toBeInTheDocument();
    const recruit = within(dialog.getByRole('group', { name: '모집 상태' }));
    const progress = within(dialog.getByRole('group', { name: '진행 상태' }));
    expect(recruit.getAllByRole('button').map((button) => button.textContent)).toEqual(['전체', '신청 접수 중', '접수 마감']);
    expect(progress.getAllByRole('button').map((button) => button.textContent)).toEqual(['전체', '준비 중', '진행 중', '종료']);
    fireEvent.click(progress.getByRole('button', { name: '준비 중' }));
    fireEvent.click(recruit.getByRole('button', { name: '신청 접수 중' }));
    // 두 줄은 하나의 선택이다 — 다른 줄에서 고르면 앞의 줄은 '전체'로 돌아간다.
    expect(progress.getByRole('button', { name: '준비 중' })).toHaveAttribute('aria-pressed', 'false');
    expect(progress.getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'true');
    expect(recruit.getByRole('button', { name: '신청 접수 중' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(dialog.getByRole('button', { name: '적용' }));
    expect(navigation.replace).toHaveBeenCalledWith(`/tournaments?${kind === 'all' ? '' : 'kind=league&'}stage=recruiting`, { scroll: false });
  });
  it('리그 탭에서 고른 성별을 주소와 요약에 그대로 싣는다', () => {
    render(<Controls {...props} filters={{ kind: 'league' }} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    fireEvent.click(within(dialog.getByRole('group', { name: '성별 부문' })).getByRole('button', { name: '여성부' }));
    fireEvent.click(dialog.getByRole('button', { name: '적용' }));
    expect(navigation.replace).toHaveBeenCalledWith('/tournaments?kind=league&genderCategory=female', { scroll: false });
  });
  it('한 줄의 전체는 그 줄의 선택만 해제하고 다른 줄의 선택은 건드리지 않는다', () => {
    render(<Controls {...props} filters={{ kind: 'league', stage: 'ongoing' }} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    const recruit = within(dialog.getByRole('group', { name: '모집 상태' }));
    const progress = within(dialog.getByRole('group', { name: '진행 상태' }));
    expect(recruit.getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(recruit.getByRole('button', { name: '전체' }));
    expect(progress.getByRole('button', { name: '진행 중' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(progress.getByRole('button', { name: '전체' }));
    expect(progress.getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(dialog.getByRole('button', { name: '적용' }));
    expect(navigation.replace).toHaveBeenCalledWith('/tournaments?kind=league', { scroll: false });
  });
  it('대회 시트의 성별 부문에는 미지정이 없다', () => {
    render(<Controls {...props} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    const genders = within(dialog.getByRole('group', { name: '성별 부문' }));
    expect(genders.getAllByRole('button').map((button) => button.textContent)).toEqual(['전체', '남성부', '여성부', '혼성']);
    expect(dialog.queryByRole('button', { name: '미지정' })).not.toBeInTheDocument();
  });
  it('대회 시트의 진행 상태 줄에는 준비 중이 없다', () => {
    render(<Controls {...props} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    expect(within(dialog.getByRole('group', { name: '모집 상태' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['전체', '신청 접수 중', '접수 마감']);
    expect(within(dialog.getByRole('group', { name: '진행 상태' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['전체', '진행 중', '종료']);
  });
  it('시트 초기화는 임시값만 해제하고 현재 유형과 시트 밖에서 고른 종목을 보존한다', () => {
    render(<Controls {...props} filters={{ kind: 'league', sportId: 'sport-1', stage: 'ongoing' }} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    fireEvent.click(dialog.getByRole('button', { name: '초기화' }));
    expect(navigation.replace).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: '적용' }));
    expect(navigation.replace).toHaveBeenCalledWith('/tournaments?kind=league&sportId=sport-1', { scroll: false });
  });
  it('날짜 줄에서 고른 날은 필터 수·요약에 넣지 않고 초기화해도 남긴다', () => {
    render(<Controls {...props} filters={{ kind: 'tournament', sido: '경기', dateFrom: '2027-01-05', dateTo: '2027-01-05' }} />);
    expect(screen.getByRole('link', { name: '필터 열기 — 현재 경기' })).toHaveTextContent('필터 1');
    expect(screen.getByRole('link', { name: '초기화' })).toHaveAttribute('href', '/tournaments?kind=tournament&dateFrom=2027-01-05&dateTo=2027-01-05');
  });
  it('종료를 고르면 오늘부터 고르는 날짜를 푼다', () => {
    render(<Controls {...props} filters={{ kind: 'tournament', dateFrom: '2027-01-05', dateTo: '2027-01-05' }} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    fireEvent.click(dialog.getByRole('button', { name: '종료' }));
    fireEvent.click(dialog.getByRole('button', { name: '적용' }));
    expect(navigation.replace).toHaveBeenCalledWith('/tournaments?kind=tournament&stage=completed', { scroll: false });
  });
  it('참가비 역전 안내는 참가비 칸 바로 밑에 띄운다', () => {
    render(<Controls {...props} sheetOpen />);
    fireEvent.change(screen.getByLabelText('최소 금액(원)'), { target: { value: '50000' } });
    fireEvent.change(screen.getByLabelText('최대 금액(원)'), { target: { value: '10000' } });
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(within(screen.getByRole('group', { name: '참가비' })).getByRole('alert')).toHaveTextContent('최대 참가비');
  });
  it('최소 금액만 고르면 요약을 "N원 이상"으로 보여 준다', () => {
    render(<Controls {...props} filters={{ kind: 'tournament', feeMin: 100000 }} />);
    expect(screen.getByText('100,000원 이상')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '필터 열기 — 현재 100,000원 이상' })).toBeInTheDocument();
  });
});

describe('한 벌의 목록 조작 — 폭에 따른 배치는 CSS 가 한다', () => {
  it('건수·필터·조건 요약·초기화를 한 번씩만 그리고 접수 토글과 정렬 선택은 두지 않는다', () => {
    render(<Controls {...props} filters={{ kind: 'tournament', stage: 'recruiting' }} total={1} />);
    const controls = within(screen.getByRole('group', { name: '대회 목록 필터' }));
    expect(controls.getByText('총 1개')).toBeInTheDocument();
    expect(controls.getByRole('link', { name: '필터 열기 — 현재 신청 접수 중' })).toHaveTextContent('필터 1');
    expect(controls.getByText('신청 접수 중', { exact: true })).toBeInTheDocument();
    expect(controls.getByRole('link', { name: '초기화' })).toHaveAttribute('href', '/tournaments?kind=tournament');
    expect(screen.queryByRole('button', { name: /최신 등록순|정렬/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '접수 중만' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
  it('읽는 순서와 탭 순서는 건수 → 조건 요약·초기화 → 필터다', () => {
    render(<Controls {...props} filters={{ kind: 'tournament', stage: 'recruiting' }} />);
    const group = screen.getByRole('group', { name: '대회 목록 필터' });
    const filter = within(group).getByRole('link', { name: /^필터 열기/ });
    const reset = within(group).getByRole('link', { name: '초기화' });
    expect(within(group).getAllByRole('link')).toEqual([reset, filter]);
    expect(within(group).getByText('총 12개').compareDocumentPosition(reset)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
  it('상태와 초기화는 필터 시트에서 적용하며 페이지를 첫 장으로 돌린다', () => {
    const filters = { kind: 'tournament' as const, stage: 'recruiting' as const };
    const view = render(<Controls {...props} filters={filters} page={3} />);
    expect(screen.getByRole('link', { name: '필터 열기 — 현재 신청 접수 중' })).toHaveAttribute('href', '/tournaments?kind=tournament&stage=recruiting&page=3&filter=1');
    view.rerender(<Controls {...props} filters={filters} page={3} sheetOpen />);
    const dialog = within(screen.getByRole('dialog', { name: '대회·리그 필터' }));
    expect(dialog.getByRole('button', { name: /^신청 접수 중$/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(dialog.getByRole('button', { name: '초기화' }));
    expect(navigation.replace).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: '적용' }));
    expect(navigation.replace).toHaveBeenCalledWith('/tournaments?kind=tournament', { scroll: false });
  });
  it('검색어 입력은 제출/지우기로 URL에 반영되고 밑줄 종목 탭 전환 시에도 검색어를 유지한다', () => {
    const view = render(<Controls {...props} />);
    const input = screen.getByRole('searchbox', { name: '대회 검색' });
    fireEvent.change(input, { target: { value: '신년 풋살' } });
    fireEvent.submit(input.closest('form')!);
    expect(navigation.replace).toHaveBeenCalledWith('/tournaments?kind=tournament&query=%EC%8B%A0%EB%85%84+%ED%92%8B%EC%82%B4', { scroll: false });

    view.rerender(<Controls {...props} filters={{ kind: 'tournament', query: '신년 풋살' }} />);
    const sportNav = within(screen.getByRole('navigation', { name: '종목 필터' }));
    fireEvent.click(sportNav.getByRole('button', { name: '풋살' }));
    expect(navigation.replace).toHaveBeenCalledWith('/tournaments?kind=tournament&query=%EC%8B%A0%EB%85%84+%ED%92%8B%EC%82%B4&sportId=sport-1', { scroll: false });

    fireEvent.click(screen.getByRole('button', { name: '검색어 지우기' }));
    expect(navigation.replace).toHaveBeenCalledWith('/tournaments?kind=tournament', { scroll: false });
  });
  it('디바운스 대기 중인 검색어가 있을 때 종목 탭을 눌러도 두 조건을 모두 유지한다', () => {
    vi.useFakeTimers();
    render(<Controls {...props} />);
    const input = screen.getByRole('searchbox', { name: '대회 검색' });
    fireEvent.change(input, { target: { value: '마포' } });
    const sportNav = within(screen.getByRole('navigation', { name: '종목 필터' }));
    fireEvent.click(sportNav.getByRole('button', { name: '풋살' }));
    expect(navigation.replace).toHaveBeenCalledWith(
      '/tournaments?kind=tournament&query=%EB%A7%88%ED%8F%AC&sportId=sport-1',
      { scroll: false },
    );
    // 기다리던 검색이 뒤늦게 나가 종목을 지우지 않는다.
    vi.advanceTimersByTime(1000);
    expect(navigation.replace).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
  it('검색어가 주소에 도착해도 그사이 더 친 글자는 남고, 밖에서 바뀐 검색어는 따라간다', () => {
    const view = render(<Controls {...props} />);
    const input = screen.getByRole('searchbox', { name: '대회 검색' });
    fireEvent.change(input, { target: { value: '한강' } });
    fireEvent.submit(input.closest('form')!);
    fireEvent.change(input, { target: { value: '한강 새' } });
    view.rerender(<Controls {...props} filters={{ kind: 'tournament', query: '한강' }} />);
    expect(input).toHaveValue('한강 새');
    view.rerender(<Controls {...props} />);
    expect(input).toHaveValue('');
  });
  it('보낸 검색어가 주소에 닿기 전에 지워도 지운 것을 보낸다', () => {
    render(<Controls {...props} />);
    const input = screen.getByRole('searchbox', { name: '대회 검색' });
    fireEvent.change(input, { target: { value: '서울' } });
    fireEvent.submit(input.closest('form')!);
    fireEvent.click(screen.getByRole('button', { name: '검색어 지우기' }));
    expect(navigation.replace).toHaveBeenCalledTimes(2);
    expect(navigation.replace.mock.calls[1][0]).not.toContain('query=');
  });
  it('검색 칸이 사라지면 기다리던 검색을 보내지 않는다', () => {
    vi.useFakeTimers();
    const view = render(<Controls {...props} />);
    fireEvent.change(screen.getByRole('searchbox', { name: '대회 검색' }), { target: { value: '마포' } });
    view.rerender(<Controls {...props} searchHidden />);
    vi.advanceTimersByTime(1000);
    expect(navigation.replace).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
  it('지역은 여러 곳을 켜고 끄며, 전체를 누르면 모두 풀린다', () => {
    render(<Controls {...props} sheetOpen />);
    const region = within(screen.getByRole('group', { name: '지역' }));
    const pressed = () => region.getAllByRole('button').filter((button) => button.getAttribute('aria-pressed') === 'true').map((button) => button.textContent);
    for (const name of ['경기', '서울', '인천', '인천']) fireEvent.click(region.getByRole('button', { name }));
    expect(pressed()).toEqual(['서울', '경기']);
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    // 누른 순서와 상관없이 주소의 순서는 같다.
    expect(navigation.replace).toHaveBeenCalledWith(`/tournaments?kind=tournament&sido=${encodeURIComponent('서울,경기')}`, { scroll: false });
    fireEvent.click(region.getByRole('button', { name: '전체' }));
    expect(pressed()).toEqual(['전체']);
  });
  it.each([
    ['서울,경기', '서울·경기'],
    ['서울,경기,인천', '서울 외 2곳'],
  ])('고른 지역 %s 는 「%s」로 요약하고 필터 수는 1이다', (sido, summary) => {
    render(<Controls {...props} filters={{ kind: 'all', sido }} />);
    const button = screen.getByRole('link', { name: `필터 열기 — 현재 ${summary}` });
    expect(button).toHaveTextContent('필터 1');
  });
});
