import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENDER_CHOICE_OPTIONS } from '@/components/admin/tournaments/tournament-gender-choice-field';
import { parsePrizeRows } from '@/lib/prize-breakdown';
import { stagePlanCounts } from '@/lib/stage-plan';
import { TOURNAMENT_SWITCH_MODE_OPTIONS } from '@/lib/tournament-format-labels';
import { server } from '@/test/msw/server';
import type { V1CreateTournamentPayload } from '@/types/api';
import { CREATE_FORMAT_OPTIONS, DEFAULT_GENDER_CATEGORY } from './create-form-model';
import AdminTournamentsNewPage from './page';

const formatLabel = (mode: string) =>
  TOURNAMENT_SWITCH_MODE_OPTIONS.find((item) => item.mode === mode)!.label;

const routerPush = vi.fn();
const routerReplace = vi.fn();
let searchParamsValue = new URLSearchParams();
let canWriteValue = true;
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush, replace: routerReplace, back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/tournaments/new',
  useSearchParams: () => searchParamsValue,
}));
vi.mock('@/hooks/use-admin-can-write', () => ({
  useAdminCanWrite: () => canWriteValue,
}));

// jsdom 은 scrollIntoView 를 구현하지 않는다 — 불가피한 브라우저 API 스텁.
const originalScrollIntoView = Element.prototype.scrollIntoView;
const scrollIntoView = vi.fn();

const TIMESTAMP = '2026-11-27T00:00:00.000Z';
const success = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: TIMESTAMP }, { status: 201 });
const failure = (status: number, code: string, message: string) =>
  HttpResponse.json({ status: 'error', statusCode: status, code, message, details: null, requestId: 'req-1', timestamp: TIMESTAMP }, { status });

let posted: V1CreateTournamentPayload[] = [];
function useCreateHandler(respond: () => Response | Promise<Response> = () => success({ id: 't-1' })) {
  server.use(
    http.post('*/api/v1/admin/tournaments', async ({ request }) => {
      posted.push((await request.json()) as V1CreateTournamentPayload);
      return respond();
    }),
  );
}

beforeAll(() => {
  Element.prototype.scrollIntoView = scrollIntoView;
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView;
  server.close();
});
beforeEach(() => {
  // 테스트 러너의 TZ 는 UTC — 입력값을 KST 로 읽는지까지 같이 본다.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime('2026-11-27T00:00:00+09:00');
  posted = [];
  searchParamsValue = new URLSearchParams();
  canWriteValue = true;
  routerPush.mockReset();
  routerReplace.mockReset();
  scrollIntoView.mockReset();
  server.use(http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.useRealTimers();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AdminTournamentsNewPage />
    </QueryClientProvider>,
  );
  return { client };
}

const field = (name: RegExp) => screen.getByLabelText(name);
const submitButton = () => screen.getByRole('button', { name: '초안 만들기' });
const barStatus = () => within(screen.getByRole('region', { name: '만들기' })).getByRole('status');
const sportGroup = () => screen.findByRole('radiogroup', { name: /종목/ });

async function pickSport(name = '풋살') {
  const group = await sportGroup();
  fireEvent.click(within(group).getByRole('radio', { name }));
}

async function fillRequired({ start = '2026-12-20T09:00' } = {}) {
  await pickSport();
  fireEvent.change(field(/대회명/), { target: { value: '  겨울컵 ' } });
  fireEvent.change(field(/대회 시작/), { target: { value: start } });
}

// 역할·이름 질의가 많은 화면이라 부하가 큰 러너에서는 기본 5초를 넘길 수 있다.
describe('대회 만들기 한 화면 폼', { timeout: 20_000 }, () => {
  it('필수 칸이 한 화면에 모두 있고, 마법사에 있던 입력은 없다', async () => {
    renderPage();
    const sports = await sportGroup();
    expect(within(sports).getAllByRole('radio')).toHaveLength(4);
    expect(within(sports).getAllByRole('radio')[0]).toHaveAttribute('id', 'create-sport');

    const formats = screen.getByRole('radiogroup', { name: /진행 방식/ });
    expect(within(formats).getAllByRole('radio')).toHaveLength(5);
    for (const option of CREATE_FORMAT_OPTIONS) {
      expect(screen.getByRole('radio', { name: option.label })).toBeInTheDocument();
    }

    expect(field(/대회명/)).toBeInTheDocument();
    expect(field(/대회 시작/)).toBeInTheDocument();
    expect(field(/신청 마감/)).toBeInTheDocument();
    expect(field(/팀 수/)).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: '성별' })).getAllByRole('radio')).toHaveLength(4);
    expect(submitButton()).toBeEnabled();

    expect(screen.queryByText(/STEP/)).toBeNull();
    expect(screen.queryByText(/단계 중/)).toBeNull();
    expect(screen.queryByRole('button', { name: '다음' })).toBeNull();
    expect(screen.queryByRole('button', { name: '이전' })).toBeNull();
    for (const label of ['참가비', '은행명', '경기 시간', '출전 인원', '교체', '장소', '대회 종료', '명단 제출 마감']) {
      expect(screen.queryByLabelText(new RegExp(label))).toBeNull();
    }
    expect(screen.queryByText(/정규리그 \+ N개 토너먼트/)).toBeNull();
    expect(screen.queryByText(/대회 리그전/)).toBeNull();
    expect(screen.queryByRole('link', { name: /정규 리그 만들기/ })).toBeNull();
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(screen.getByText('장소·참가비·규칙·이미지는 초안에서 채워요.')).toBeInTheDocument();
    // 제목·단계 표시·맨 아래 안내가 이미 말하는 문장은 다시 쓰지 않는다.
    expect(screen.queryByText(/꼭 필요한 6가지만 정하면/)).toBeNull();
    expect(screen.queryByText(/혼성을 고르면 남녀 인원 조건/)).toBeNull();
  });

  it('시작을 고르면 신청 마감을 3일 전 밤으로 채우고, 직접 고친 뒤에는 지킨다', async () => {
    renderPage();
    await sportGroup();
    fireEvent.change(field(/대회 시작/), { target: { value: '2026-12-20T09:00' } });
    expect(field(/신청 마감/)).toHaveValue('2026-12-17T23:59');
    expect(screen.getByText('시작 3일 전 밤으로 미리 채웠어요. 바꿔도 돼요.')).toBeInTheDocument();

    fireEvent.change(field(/신청 마감/), { target: { value: '2026-12-10T18:00' } });
    expect(screen.queryByText('시작 3일 전 밤으로 미리 채웠어요. 바꿔도 돼요.')).toBeNull();
    fireEvent.change(field(/대회 시작/), { target: { value: '2026-12-25T09:00' } });
    expect(field(/신청 마감/)).toHaveValue('2026-12-10T18:00');
  });

  it('시작이 3일 안쪽이면 마감을 비워 두고 주의를 보인다', async () => {
    renderPage();
    await sportGroup();
    fireEvent.change(field(/대회 시작/), { target: { value: '2026-11-29T09:00' } });
    expect(field(/신청 마감/)).toHaveValue('');
    expect(screen.getByText('대회가 곧 시작해서 미리 채우지 않았어요. 직접 정해 주세요.')).toBeInTheDocument();
  });

  it('팀 수는 스텝과 입력 모두 2~64 안에서 움직이고 진행 방식에 맞는 문장을 보인다', async () => {
    renderPage();
    await sportGroup();
    const count = field(/팀 수/);
    expect(count).toHaveValue('8');
    expect(count).toHaveAccessibleDescription('A·B조 4팀씩 → 4강 → 결승, 경기 15개로 치러요.');

    fireEvent.click(screen.getByRole('button', { name: '한 팀 늘리기' }));
    expect(count).toHaveValue('9');
    expect(count).toHaveAccessibleDescription('예선 조별리그와 결선을 원하는 크기·단계로 자유롭게 구성해요.');

    fireEvent.change(count, { target: { value: '1a2' } });
    expect(count).toHaveValue('12');

    fireEvent.change(count, { target: { value: '2' } });
    expect(screen.getByRole('button', { name: '한 팀 줄이기' })).toBeDisabled();
    fireEvent.change(count, { target: { value: '64' } });
    expect(screen.getByRole('button', { name: '한 팀 늘리기' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '한 팀 줄이기' })).toBeEnabled();

    fireEvent.change(count, { target: { value: '6' } });
    fireEvent.click(screen.getByRole('radio', { name: formatLabel('league') }));
    expect(count).toHaveAccessibleDescription('모든 팀이 한 번씩 겨뤄 경기 15개로 치러요.');
  });

  it('여러 단계와 복수 토너먼트에서는 64팀을 넘어 128팀까지 스텝하고 65~128팀 결과를 보여 준다', async () => {
    renderPage();
    await sportGroup();
    fireEvent.click(screen.getByRole('radio', { name: formatLabel('staged') }));
    const count = field(/팀 수/);
    fireEvent.change(count, { target: { value: '64' } });
    const plus = screen.getByRole('button', { name: '한 팀 늘리기' });
    expect(plus).toBeEnabled();
    fireEvent.click(plus);
    expect(count).toHaveValue('65');
    expect(screen.getAllByText(/예선 9개 조\(경기 \d+개\)로 시작해요/).length).toBeGreaterThanOrEqual(1);

    fireEvent.change(count, { target: { value: '128' } });
    expect(plus).toBeDisabled();
  });

  it('빈 팀 수에서 스텝을 누르면 2로 시작한다', async () => {
    renderPage();
    await sportGroup();
    fireEvent.change(field(/팀 수/), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '한 팀 늘리기' }));
    expect(field(/팀 수/)).toHaveValue('2');
  });

  it('접힌 경기 규칙에서 고른 출전 인원만 더해 보낸다', async () => {
    useCreateHandler();
    server.use(http.get('*/api/v1/admin/competition-configs/lineup-size-options', () => HttpResponse.json({
      status: 'success', timestamp: TIMESTAMP,
      data: {
        sportId: 'sport-futsal', supported: true, options: [8, 11], defaultMaxPlayers: 11,
        substitutionModes: ['limited', 'rolling'], defaultSubstitutionMode: 'limited', defaultMaxSubstitutions: 5,
        defaultPeriods: [{ label: '전반', durationMinutes: 45 }, { label: '후반', durationMinutes: 45 }],
      },
    })));
    renderPage();
    await fillRequired();
    const toggle = await screen.findByRole('button', { name: /경기 규칙/ });
    expect(screen.queryByRole('button', { name: '8명' })).not.toBeInTheDocument();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: '8명' }));
    expect(toggle).toHaveTextContent('8명 · 전반 45분 · 후반 45분 · 교체 5회');
    fireEvent.click(submitButton());

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ lineupMaxPlayers: 8 });
    expect(posted[0]).not.toHaveProperty('substitutionMode');
  });

  it('채운 값을 서버 기본값을 덮지 않는 최소 필드로 보내고 개요로 이동한다 — 연달아 눌러도 한 번만', async () => {
    useCreateHandler(async () => {
      await delay(30);
      return success({ id: 't-1' });
    });
    renderPage();
    await fillRequired();
    const submit = submitButton();
    fireEvent.click(submit);
    fireEvent.click(submit);
    fireEvent.submit(submit.closest('form')!);
    expect(submit).toHaveAttribute('aria-busy', 'true');

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/admin/tournaments/t-1/overview?created=1'));
    expect(posted).toHaveLength(1);
    expect(posted[0]).toStrictEqual({
      sportId: 'sport-futsal',
      title: '겨울컵',
      format: 'group_knockout',
      scheduledAt: '2026-12-20T00:00:00.000Z',
      registrationDeadlineAt: '2026-12-17T14:59:00.000Z',
      teamCount: 8,
    });
    // 이동하는 동안 다시 눌러 같은 대회를 또 만들 수 없다.
    expect(submit).toBeDisabled();
  });

  it('만드는 중에는 혼성 인원 칸도 잠기고, 하단 바는 홈 표시줄 여백을 둔다', async () => {
    useCreateHandler(async () => {
      await delay(50);
      return success({ id: 't-1' });
    });
    renderPage();
    await fillRequired();
    const quota = (label: string) => screen.getByRole('spinbutton', { name: label });
    fireEvent.click(screen.getByRole('radio', { name: '혼성' }));
    for (const label of ['남성 최소', '남성 최대', '여성 최소', '여성 최대']) expect(quota(label)).toBeEnabled();

    fireEvent.click(submitButton());

    await screen.findByRole('button', { name: '만드는 중…' });
    for (const label of ['남성 최소', '남성 최대', '여성 최소', '여성 최대']) expect(quota(label)).toBeDisabled();
    expect(screen.getByRole('region', { name: '만들기' }).style.paddingBottom).toBe('calc(12px + var(--v1-shell-safe-bottom, 0px))');
    await waitFor(() => expect(routerPush).toHaveBeenCalled());
  });

  it('여러 단계는 팀 수에 맞는 stagePlan 을 함께 보내고, 다른 방식으로 돌아오면 보내지 않는다', async () => {
    useCreateHandler();
    renderPage();
    await fillRequired();
    fireEvent.click(screen.getByRole('radio', { name: formatLabel('staged') }));
    fireEvent.change(field(/팀 수/), { target: { value: '24' } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].format).toBe('league_knockouts');
    expect(stagePlanCounts(posted[0].stagePlan!).teams).toBe(24);
    cleanup();

    renderPage();
    await fillRequired();
    fireEvent.click(screen.getByRole('radio', { name: formatLabel('staged') }));
    fireEvent.change(field(/팀 수/), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('radio', { name: formatLabel('knockout') }));
    expect(field(/팀 수/)).toHaveValue('8');
    fireEvent.click(submitButton());
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1].format).toBe('knockout');
    expect(posted[1]).not.toHaveProperty('stagePlan');
  });

  it('복수 토너먼트는 여러 단계와 별도로 선택하고 기존 운영 경로로 생성한다', async () => {
    useCreateHandler();
    renderPage();
    await fillRequired();
    expect(within(screen.getByRole('radiogroup', { name: /진행 방식/ })).getAllByRole('radio')).toHaveLength(5);
    fireEvent.click(screen.getByRole('radio', { name: formatLabel('staged') }));
    fireEvent.click(screen.getByRole('radio', { name: formatLabel('league_knockouts') }));
    fireEvent.click(submitButton());
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].format).toBe('league_knockouts');
    expect(posted[0]).not.toHaveProperty('stagePlan');
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/admin/tournaments/t-1/overview?created=1'));
  });

  it('주소에 format=staged 가 있으면 처음부터 여러 단계가 골라져 있고 초기 단계 안내가 보인다', async () => {
    searchParamsValue = new URLSearchParams('format=staged');
    renderPage();
    await sportGroup();
    expect(screen.getByRole('radio', { name: formatLabel('staged') })).toBeChecked();
    expect(screen.getByRole('radio', { name: formatLabel('group_knockout') })).not.toBeChecked();
    const rail = screen.getByRole('complementary', { name: '실시간 구성 미리보기' });
    expect(within(rail).getByText('여러 단계 초기 구성')).toBeInTheDocument();
  });

  describe('성별', () => {
    const quota = (label: string) => screen.getByRole('spinbutton', { name: label });

    it('기본값 칸이 골라져 있고 「기본」 표시가 붙는다', async () => {
      renderPage();
      await sportGroup();
      const defaultLabel = GENDER_CHOICE_OPTIONS.find(([value]) => value === DEFAULT_GENDER_CATEGORY)![1];
      const defaultRadio = screen.getByRole('radio', { name: defaultLabel });
      expect(defaultRadio).toBeChecked();
      expect(within(defaultRadio.closest('label')!).getByText('기본')).toBeInTheDocument();
    });

    it('혼성일 때만 인원 칸이 보이고, 남성부로 갔다 와도 입력이 남지만 남성부 요청에는 실리지 않는다', async () => {
      let call = 0;
      useCreateHandler(() => (call++ === 0 ? failure(400, 'X', '잠시 실패했어요.') : success({ id: 't-1' })));
      renderPage();
      await fillRequired();
      expect(screen.queryByRole('spinbutton', { name: '남성 최소' })).toBeNull();

      fireEvent.click(screen.getByRole('radio', { name: '혼성' }));
      expect(
        screen.getByText('초안 기본 최대 선수 수(10명) 기준으로 검증해요. 더 큰 인원은 초안 생성 후 대회 정보에서 바꿀 수 있어요.'),
      ).toBeInTheDocument();
      for (const label of ['남성 최소', '남성 최대', '여성 최소', '여성 최대']) {
        expect(quota(label)).toBeInTheDocument();
        expect(quota(label)).toHaveAttribute('max', '10');
      }
      fireEvent.change(quota('남성 최소'), { target: { value: '2' } });

      fireEvent.click(screen.getByRole('radio', { name: '남성부' }));
      expect(screen.queryByRole('spinbutton', { name: '남성 최소' })).toBeNull();
      fireEvent.click(submitButton());
      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0].genderCategory).toBe('male');
      expect(Object.keys(posted[0]).filter((key) => key.startsWith('genderM'))).toEqual([]);
      await screen.findByText('잠시 실패했어요.');

      fireEvent.click(screen.getByRole('radio', { name: '혼성' }));
      expect(quota('남성 최소')).toHaveValue(2);
      fireEvent.click(submitButton());
      await waitFor(() => expect(posted).toHaveLength(2));
      expect(posted[1].genderCategory).toBe('mixed');
      expect(posted[1].genderMinMale).toBe(2);
      expect(Object.keys(posted[1]).filter((key) => key.startsWith('genderM'))).toEqual(['genderMinMale']);
    });
  });

  it('빈 폼에서 눌러도 요청 없이 칸 아래에 이유를 보이고 첫 오류 칸으로 간다', async () => {
    useCreateHandler();
    renderPage();
    await sportGroup();
    const submit = submitButton();
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    expect(posted).toHaveLength(0);
    const alerts = screen.getAllByRole('alert');
    expect(alerts.map((alert) => alert.textContent)).toEqual([
      '종목을 선택해 주세요.',
      '대회명을 입력해 주세요.',
      '대회 시작 일시를 선택해 주세요.',
      '신청 마감 일시를 선택해 주세요.',
    ]);
    for (const alert of alerts) {
      expect(document.getElementById(alert.getAttribute('data-error-focus')!)).not.toBeNull();
    }
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById('create-sport')));
    expect(scrollIntoView).toHaveBeenCalled();

    await pickSport();
    expect(screen.queryByText('종목을 선택해 주세요.')).toBeNull();
    expect(screen.getAllByRole('alert')).toHaveLength(3);
  });

  it('혼성 인원 오류는 남성 최소 칸을 가리킨다', async () => {
    renderPage();
    await fillRequired();
    fireEvent.click(screen.getByRole('radio', { name: '혼성' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: '남성 최소' }), { target: { value: '6' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: '여성 최소' }), { target: { value: '5' } });
    fireEvent.click(submitButton());

    const alert = await screen.findByText('성별 최소 인원 합이 최대 선수 수(현재 기본 10명)를 넘을 수 없어요.');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(document.getElementById(alert.getAttribute('data-error-focus')!)).toBe(screen.getByRole('spinbutton', { name: '남성 최소' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('spinbutton', { name: '남성 최소' })));
  });

  it('하단 바가 남은 일과 고칠 칸을 말한다', async () => {
    useCreateHandler();
    renderPage();
    await sportGroup();
    expect(barStatus()).toHaveTextContent('종목 외 3가지가 남았어요');

    await fillRequired();
    expect(barStatus()).toHaveTextContent('필수 정보를 모두 채웠어요');

    fireEvent.change(field(/신청 마감/), { target: { value: '2026-12-21T09:00' } });
    fireEvent.click(submitButton());
    expect(posted).toHaveLength(0);
    expect(barStatus()).toHaveTextContent('신청 마감을 고쳐 주세요');
    expect(screen.getByText('신청 마감은 대회 시작 전이어야 해요.')).toHaveAttribute('role', 'alert');
  });

  it('서버가 거절하면 이유를 폼 안 알림으로 남기고 입력을 지키며, 고치거나 다시 누르기 전까지 사라지지 않는다', async () => {
    let call = 0;
    useCreateHandler(() =>
      call++ === 0
        ? failure(400, 'TOURNAMENT_TEAM_COUNT_INVALID', '이 진행 방식은 최대 64팀까지 설정할 수 있어요.')
        : success({ id: 't-9' }),
    );
    renderPage();
    await fillRequired();
    fireEvent.click(submitButton());

    const banner = await screen.findByText('이 진행 방식은 최대 64팀까지 설정할 수 있어요.');
    expect(banner).toHaveAttribute('role', 'alert');
    expect(routerPush).not.toHaveBeenCalled();
    expect(field(/대회명/)).toHaveValue('  겨울컵 ');
    expect(field(/대회 시작/)).toHaveValue('2026-12-20T09:00');
    await waitFor(() => expect(submitButton()).toBeEnabled());
    expect(banner).toBeInTheDocument();

    fireEvent.change(field(/대회명/), { target: { value: '겨울컵 2' } });
    expect(banner).not.toBeInTheDocument();

    fireEvent.click(submitButton());
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/admin/tournaments/t-9/overview?created=1'));
    expect(posted).toHaveLength(2);
  });

  it('거절된 뒤 고치지 않고 다시 눌러도 같은 이유가 또 오면 알림이 다시 나온다', async () => {
    useCreateHandler(() => failure(409, 'DUPLICATE_TOURNAMENT', '같은 이름의 대회가 이미 있어요.'));
    renderPage();
    await fillRequired();
    fireEvent.click(submitButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('같은 이름의 대회가 이미 있어요.');
    await waitFor(() => expect(submitButton()).toBeEnabled());

    fireEvent.click(submitButton());
    expect(screen.queryByText('같은 이름의 대회가 이미 있어요.')).toBeNull();
    expect(await screen.findByRole('alert')).toHaveTextContent('같은 이름의 대회가 이미 있어요.');
    expect(posted).toHaveLength(2);
  });

  it('오류가 난 칸은 aria-invalid 와 설명으로 이유에 이어지고, 고치면 풀린다', async () => {
    renderPage();
    const sports = await sportGroup();
    fireEvent.click(submitButton());

    expect(sports).toHaveAttribute('aria-invalid', 'true');
    expect(sports).toHaveAccessibleDescription('종목을 선택해 주세요.');
    expect(field(/대회명/)).toHaveAttribute('aria-invalid', 'true');
    expect(field(/대회명/)).toHaveAccessibleDescription('대회명을 입력해 주세요.');
    expect(field(/대회 시작/)).toHaveAttribute('aria-invalid', 'true');
    expect(field(/대회 시작/)).toHaveAccessibleDescription('대회 시작 일시를 선택해 주세요.');
    expect(field(/신청 마감/)).toHaveAttribute('aria-invalid', 'true');
    expect(field(/신청 마감/)).toHaveAccessibleDescription('신청 마감 일시를 선택해 주세요.');

    await pickSport();
    expect(sports).toHaveAttribute('aria-invalid', 'false');
    expect(sports).not.toHaveAccessibleDescription();
  });

  it('팀 수가 첫 오류이면 팀 수 칸으로 가서 이유와 이어진다', async () => {
    renderPage();
    await fillRequired();
    fireEvent.change(field(/팀 수/), { target: { value: '' } });
    fireEvent.click(submitButton());

    const alert = await screen.findByText('참가 팀 수는 2~64개여야 해요.');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveAttribute('data-error-focus', 'create-team-count');
    await waitFor(() => expect(document.activeElement).toBe(field(/팀 수/)));
    expect(field(/팀 수/)).toHaveAttribute('aria-invalid', 'true');
    expect(field(/팀 수/)).toHaveAccessibleDescription('참가 팀 수는 2~64개여야 해요.');
  });

  it('시작을 고르면 시작 오류와 함께 자동으로 채워진 마감의 오류도 사라진다', async () => {
    renderPage();
    await sportGroup();
    fireEvent.click(submitButton());
    expect(screen.getByText('대회 시작 일시를 선택해 주세요.')).toBeInTheDocument();
    expect(screen.getByText('신청 마감 일시를 선택해 주세요.')).toBeInTheDocument();

    fireEvent.change(field(/대회 시작/), { target: { value: '2026-12-20T09:00' } });
    expect(field(/신청 마감/)).toHaveValue('2026-12-17T23:59');
    expect(screen.queryByText('대회 시작 일시를 선택해 주세요.')).toBeNull();
    expect(screen.queryByText('신청 마감 일시를 선택해 주세요.')).toBeNull();
    // 다른 칸의 오류는 그대로다.
    expect(screen.getByText('종목을 선택해 주세요.')).toBeInTheDocument();
  });

  it('종목을 한 번 불러온 뒤 재조회가 실패해도 칩을 그대로 둔다', async () => {
    const { client } = renderPage();
    const sports = await sportGroup();
    server.use(http.get('*/api/v1/master/sports', () => failure(500, 'INTERNAL_ERROR', '서버 오류예요.')));
    // react-query 는 상태 변화를 다음 틱에 알려 주므로 화면이 갱신될 때까지 흘려보낸다.
    await act(async () => {
      await client.refetchQueries();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(client.getQueryCache().findAll().some((query) => query.state.status === 'error')).toBe(true);
    expect(screen.queryByText('종목을 불러오지 못했어요.')).toBeNull();
    expect(within(sports).getAllByRole('radio')).toHaveLength(4);
  });

  it('종목을 못 불러오면 이유와 다시 불러오기를 보인다', async () => {
    let broken = true;
    server.use(
      http.get('*/api/v1/master/sports', () =>
        broken
          ? failure(500, 'INTERNAL_ERROR', '서버 오류예요.')
          : HttpResponse.json({ status: 'success', data: [{ id: 'sport-futsal', name: '풋살', levels: [] }], timestamp: TIMESTAMP }),
      ),
    );
    renderPage();
    expect(await screen.findByText('종목을 불러오지 못했어요.')).toBeInTheDocument();
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByRole('radio', { name: '풋살' })).toBeInTheDocument();
    expect(screen.queryByText('종목을 불러오지 못했어요.')).toBeNull();
  });

  it('예전 마법사가 남긴 draftId 주소는 폼 대신 그 대회 개요로 보낸다', async () => {
    searchParamsValue = new URLSearchParams('draftId=abc');
    renderPage();
    expect(screen.getByText('대회 화면으로 이동하고 있어요.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/대회명/)).toBeNull();
    await waitFor(() => expect(routerReplace).toHaveBeenCalledWith('/admin/tournaments/abc/overview'));
  });

  it('목록으로 돌아가는 링크가 둘 있다', async () => {
    renderPage();
    await sportGroup();
    expect(screen.getByRole('link', { name: '대회 목록으로' })).toHaveAttribute('href', '/admin/tournaments');
    expect(screen.getByRole('link', { name: '취소' })).toHaveAttribute('href', '/admin/tournaments');
  });

  it('쓰기 권한이 없으면 읽기 전용 안내를 보이고 입력과 제출을 잠근다', async () => {
    canWriteValue = false;
    useCreateHandler();
    renderPage();
    await sportGroup();

    expect(screen.getByText('조회 권한으로 접속했어요. 대회를 만들려면 쓰기 권한이 필요해요.')).toBeInTheDocument();
    expect(field(/대회명/)).toBeDisabled();
    expect(field(/팀 수/)).toBeDisabled();
    expect(submitButton()).toBeDisabled();
    fireEvent.click(submitButton());
    expect(posted).toHaveLength(0);
  });

  it('실시간 구성 미리보기 레일에 종목·성별·포맷 요약·KST 일시를 표시한다', async () => {
    renderPage();
    await fillRequired();
    fireEvent.click(screen.getByRole('radio', { name: '남성부' }));

    const rail = screen.getByRole('complementary', { name: '실시간 구성 미리보기' });
    expect(within(rail).getByText('풋살')).toBeInTheDocument();
    expect(within(rail).getByText('남성부')).toBeInTheDocument();
    expect(within(rail).getByText('12.20 09:00')).toBeInTheDocument();
    expect(within(rail).getByText('12.17 23:59')).toBeInTheDocument();
    expect(within(rail).getByText('A·B조 4팀씩 → 4강 → 결승, 경기 15개로 치러요.')).toBeInTheDocument();
  });

  describe('상금 · 시상 안내 (선택)', () => {
    const toggleButton = () => screen.getByRole('button', { name: /상금 · 시상 안내 \(선택\)/ });

    it('기본은 접혀 있고, 펼치면 총상금·배분·요약을 입력해 함께 제출한다', async () => {
      useCreateHandler();
      renderPage();
      await fillRequired();

      expect(toggleButton()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByLabelText('총상금')).toBeNull();
      expect(screen.queryByLabelText('상금과 시상 요약')).toBeNull();

      fireEvent.click(toggleButton());
      expect(toggleButton()).toHaveAttribute('aria-expanded', 'true');

      fireEvent.change(field(/^총상금$/), { target: { value: '1000000' } });
      fireEvent.click(screen.getByRole('button', { name: '시상 추가' }));
      fireEvent.change(screen.getByRole('combobox', { name: '상금 항목 1 이름' }), { target: { value: '우승' } });
      fireEvent.change(screen.getByRole('textbox', { name: '상금 항목 1 내용' }), { target: { value: '600000' } });
      const summaryTextarea = field(/^상금과 시상 요약$/);
      expect(summaryTextarea).toHaveAttribute('maxLength', '500');
      fireEvent.change(summaryTextarea, { target: { value: '  우승팀 현금 + 트로피  ' } });

      // 접었다 다시 펼쳐도 입력값이 유지된다.
      fireEvent.click(toggleButton());
      expect(toggleButton()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByText('총상금 1,000,000원 · 시상 1개 항목 · 요약 입력됨')).toBeInTheDocument();
      fireEvent.click(toggleButton());
      expect(field(/^총상금$/)).toHaveValue('1,000,000');
      expect(field(/^상금과 시상 요약$/)).toHaveValue('  우승팀 현금 + 트로피  ');

      const rail = screen.getByRole('complementary', { name: '실시간 구성 미리보기' });
      expect(within(rail).getByText('우승팀 현금 + 트로피')).toBeInTheDocument();

      fireEvent.click(submitButton());
      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0].prizePool).toBe(1000000);
      expect(posted[0].prizeSummary).toBe('우승팀 현금 + 트로피');
      expect(parsePrizeRows(posted[0].prizeBreakdown!)).toEqual([
        { category: '팀 시상', label: '우승', amount: '600,000원' },
      ]);
    });

    it('총상금에 0을 넣고 접은 채 제출하면 섹션을 열어 총상금 칸에 초점을 맞춘다', async () => {
      useCreateHandler();
      renderPage();
      await fillRequired();

      fireEvent.click(toggleButton());
      fireEvent.change(field(/^총상금$/), { target: { value: '0' } });
      fireEvent.click(toggleButton());
      expect(toggleButton()).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(submitButton());
      expect(posted).toHaveLength(0);
      expect(barStatus()).toHaveTextContent('총상금을 고쳐 주세요');
      const alert = await screen.findByText(/총상금은 1~/);
      expect(alert).toHaveAttribute('role', 'alert');
      expect(toggleButton()).toHaveAttribute('aria-expanded', 'true');
      await waitFor(() => expect(document.activeElement).toBe(field(/^총상금$/)));
    });

    it('쓰기 권한이 없으면 상금 섹션 안의 입력도 모두 잠긴다', async () => {
      canWriteValue = false;
      renderPage();
      await sportGroup();

      fireEvent.click(toggleButton());
      expect(field(/^총상금$/)).toBeDisabled();
      expect(screen.getByRole('button', { name: '시상 추가' })).toBeDisabled();
      expect(field(/^상금과 시상 요약$/)).toBeDisabled();
    });
  });
});
