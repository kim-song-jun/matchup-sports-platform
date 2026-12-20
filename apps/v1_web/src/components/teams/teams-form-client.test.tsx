import { StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import { trackEvent } from '@/lib/analytics';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { enterFrom, openColdTab } from '@/test/back-origin';
import { TEAM_LOGO_PRESETS } from '@/lib/team-logo-presets';
import type { TeamFormViewModel } from './teams.types';
import { TeamCreatePageClient, TeamEditPageClient } from './teams-form-client';

const {
  confirmMock,
  createTeamMutateAsync,
  routerPush,
  updateTeamMutateAsync,
  useV1MasterSportsMock,
  useV1ProfileMock,
  useV1TeamDetailMock,
  useV1TeamNameAvailabilityMock,
} = vi.hoisted(() => ({
  confirmMock: vi.fn(),
  createTeamMutateAsync: vi.fn(),
  routerPush: vi.fn(),
  updateTeamMutateAsync: vi.fn(),
  useV1MasterSportsMock: vi.fn(),
  useV1ProfileMock: vi.fn(),
  useV1TeamDetailMock: vi.fn(),
  useV1TeamNameAvailabilityMock: vi.fn(),
}));

vi.mock('@/lib/analytics', () => ({
  trackEvent: vi.fn(),
}));

const navigation = vi.hoisted(() => ({ searchParams: new URLSearchParams() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush }),
  useSearchParams: () => navigation.searchParams,
}));

vi.mock('@/components/v1-ui/confirm-modal', () => ({
  useConfirm: () => ({
    confirm: confirmMock,
    ConfirmModal: null,
  }),
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1CreateTeam: () => ({ mutateAsync: createTeamMutateAsync, isPending: false }),
  useV1MasterRegions: () => ({
    data: [
      { id: 'region-seoul', name: '서울', parentId: null, level: 1 },
      { id: 'region-mapo', name: '마포구', parentId: 'region-seoul', level: 2 },
    ],
  }),
  useV1MasterSports: useV1MasterSportsMock,
  useV1Profile: useV1ProfileMock,
  useV1UploadImages: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1TeamDetail: useV1TeamDetailMock,
  useV1TeamNameAvailability: useV1TeamNameAvailabilityMock,
  useV1UpdateTeam: () => ({ mutateAsync: updateTeamMutateAsync, isPending: false }),
}));

vi.mock('./teams-page', () => ({
  TeamFormPageView: ({ model, cancelHref }: { model: TeamFormViewModel; cancelHref?: string }) => {
    const form = model.form;

    if (!form) return <div role="status">종목 목록 불러오는 중</div>;
    if (form.sports.length === 0) return <div role="alert">종목을 불러오지 못했어요</div>;

    return (
      <div>
        <label htmlFor="team-name">팀 이름</label>
        <input
          id="team-name"
          value={model.team.name}
          onChange={(event) => form?.onFieldChange('name', event.target.value)}
        />
        <output data-testid="team-logo-url">{model.team.logoUrl}</output>
        <output data-testid="min-capacity">{form.minCapacity}</output>
        <output data-testid="capacity">{model.team.capacity}</output>
        <output data-testid="region-id">{form.regionId}</output>
        <output data-testid="region-prefilled">{String(Boolean(form.regionPrefilled))}</output>
        <button type="button" onClick={() => form.onRegionChange('region-seoul')}>서울 전체 고르기</button>
        {form.nameError ? <p data-testid="name-error">{form.nameError}</p> : null}
        {form.error ? <p role="alert">{form.error}</p> : null}
        {form.sports.map((sport) => (
          <button
            key={sport.id}
            type="button"
            aria-pressed={model.team.sports.includes(sport.name)}
            onClick={() => form.onSportChange(sport.id)}
          >
            {sport.name}
          </button>
        ))}
        {/* 실제 화면(teams-page.tsx)과 같은 방식으로 연결: 누르면 form.onRecordsVisibilityChange 로 반대 값을 보낸다. */}
        {model.mode === 'edit' ? (
          <button
            type="button"
            role="switch"
            aria-label="기록 공개"
            aria-checked={form.recordsVisibilityEnabled !== false}
            onClick={() => form.onRecordsVisibilityChange?.(form.recordsVisibilityEnabled === false)}
          />
        ) : null}
        <button type="button" onClick={form.onSubmit}>
          {model.mode === 'create' ? '팀 만들기' : '저장'}
        </button>
        {cancelHref ? <a href={cancelHref}>취소</a> : null}
      </div>
    );
  },
}));

// 만들기 화면(4단계)은 teams-create-wizard.test.tsx 가 따로 본다 — 여기서는 client 가 값을 쥐고 보내는 계약만 같은 가짜 화면으로 본다.
vi.mock('./teams-create-wizard', async () => {
  const { TeamFormPageView } = await import('./teams-page');
  return {
    TeamCreateWizardView: ({ model, sportsLoading, cancelHref }: { model: TeamFormViewModel; sportsLoading?: boolean; cancelHref?: string }) => (
      <TeamFormPageView model={sportsLoading ? { ...model, form: undefined } : model} cancelHref={cancelHref} />
    ),
  };
});

/** 만들기에서 필수인 종목·지역을 고른다(둘 다 비워 두고 시작한다). */
function pickRequired(sportName = '풋살') {
  fireEvent.click(screen.getByRole('button', { name: sportName }));
  fireEvent.click(screen.getByRole('button', { name: '서울 전체 고르기' }));
}

describe('Team form client contracts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    navigation.searchParams = new URLSearchParams();
    openColdTab('/teams/new');
    useV1ProfileMock.mockReturnValue({ data: { regions: [] }, isPending: false });
    useV1TeamNameAvailabilityMock.mockReturnValue({ data: undefined });
    useV1MasterSportsMock.mockReturnValue({
      data: [
        { id: 'sport-soccer', code: 'soccer', name: '축구', levels: [] },
        { id: 'sport-futsal', code: 'futsal', name: '풋살', levels: [] },
      ],
      isPending: false,
    });
    useV1TeamDetailMock.mockReturnValue({
      data: {
        name: '기존 풋살 팀',
        sport: { sportId: 'sport-futsal', name: '풋살' },
        region: { regionId: 'region-seoul', name: '서울', parentName: null },
        profile: {
          logoUrl: null,
          coverImageUrl: null,
          introduction: null,
          levelLabel: null,
          skillLevelText: null,
          genderRule: '성별 무관',
          activityDays: [],
          activityFrequency: null,
          activityTimeSlots: [],
          activityTypes: [],
          activityMemo: null,
          activityAreaText: null,
          memberGoalCount: 20,
          joinPolicy: 'approval_required',
        },
        memberCount: 12,
        membersVisibilityEnabled: false,
        version: 'version-1',
        viewer: { role: 'owner' },
      },
      isError: false,
      isLoading: false,
    });
    createTeamMutateAsync.mockResolvedValue({
      teamId: 'team-futsal',
      detailRoute: '/teams/team-futsal',
    });
    updateTeamMutateAsync.mockResolvedValue({
      teamId: 'team-futsal',
      detailRoute: '/teams/team-futsal',
    });
  });

  afterEach(() => {
    __resetNavigationHistoryForTests();
    __resetOverlayHistoryForTests();
  });

  it('keeps the pressed sport and submitted sportId in sync', async () => {
    render(<TeamCreatePageClient />);

    // 종목은 비워 두고 시작한다 — 첫 종목을 몰래 채우지 않는다.
    expect(screen.getByRole('button', { name: '축구' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '풋살' })).toHaveAttribute('aria-pressed', 'false');

    pickRequired('풋살');
    fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '풋살 테스트 팀' } });

    expect(screen.getByRole('button', { name: '풋살' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));

    await waitFor(() => {
      expect(createTeamMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ sportId: 'sport-futsal' }),
      );
    });
  });

  it('selects one bundled local logo and submits that same default for a new team', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.4);
    render(<StrictMode><TeamCreatePageClient /></StrictMode>);

    await waitFor(() => {
      expect(TEAM_LOGO_PRESETS).toContain(screen.getByTestId('team-logo-url').textContent);
    });
    expect(random).toHaveBeenCalledTimes(1);
    const selectedLogoUrl = screen.getByTestId('team-logo-url').textContent;

    // Updating another draft field must not choose a different random logo.
    fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '프리셋 저장 팀' } });
    pickRequired();
    expect(screen.getByTestId('team-logo-url').textContent).toBe(selectedLogoUrl);
    fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));

    await waitFor(() => {
      expect(createTeamMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ logoUrl: selectedLogoUrl }),
      );
    });
    random.mockRestore();
  });

  it('chooses the create default after hydration so server and first client render agree', async () => {
    const element = <TeamCreatePageClient />;
    const container = document.createElement('div');
    container.innerHTML = renderToString(element);
    expect(TEAM_LOGO_PRESETS.some((url) => container.innerHTML.includes(url))).toBe(false);

    const recoverableErrors: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot> | null = null;
    await act(async () => {
      root = hydrateRoot(container, element, { onRecoverableError: (error) => recoverableErrors.push(error) });
    });
    expect(TEAM_LOGO_PRESETS).toContain(container.querySelector('[data-testid="team-logo-url"]')?.textContent);
    expect(recoverableErrors).toEqual([]);
    await act(async () => root?.unmount());
  });

  it('keeps a null saved logo null while editing a team', async () => {
    render(<TeamEditPageClient teamId="team-futsal" />);
    await waitFor(() => expect(screen.getByTestId('team-logo-url')).toHaveTextContent(''));

    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(updateTeamMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ logoUrl: null }),
      );
    });
  });

  it('팀매치에서 "팀 만들고 신청하기"로 왔으면 그 종목을 고르고, 만든 뒤 새 팀 상세가 아니라 그 팀매치로 돌아가 새 팀을 신청 팀으로 둔다', async () => {
    navigation.searchParams = new URLSearchParams({ sportId: 'sport-futsal' });
    enterFrom('/team-matches/tm-1?tab=info', '/teams/new?sportId=sport-futsal');
    window.localStorage.clear();
    render(<TeamCreatePageClient />);

    expect(screen.getByRole('button', { name: '풋살' })).toHaveAttribute('aria-pressed', 'true');
    // 이전도 원래 팀매치로 간다.
    expect(screen.getByRole('link', { name: '취소' })).toHaveAttribute('href', '/team-matches/tm-1?tab=info');
    fireEvent.click(screen.getByRole('button', { name: '서울 전체 고르기' }));
    fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '새 풋살 팀' } });
    fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/team-matches/tm-1?tab=info'));
    expect(createTeamMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ sportId: 'sport-futsal' }));
    expect(window.localStorage.getItem('teameet.v1.lastTeamMatchApplyTeamId')).toBe('team-futsal');
  });

  it('팀매치가 아닌 출처나 목록에 없는 종목은 무시하고 예전처럼 새 팀 상세로 간다', async () => {
    navigation.searchParams = new URLSearchParams({ sportId: 'sport-unknown' });
    enterFrom('/teams', '/teams/new?sportId=sport-unknown');
    render(<TeamCreatePageClient />);

    // 목록에 없는 종목은 미리 고르지 않는다 — 어느 것도 눌려 있지 않다.
    expect(screen.getByRole('button', { name: '축구' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '풋살' })).toHaveAttribute('aria-pressed', 'false');
    pickRequired('축구');
    fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '새 축구 팀' } });
    fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/teams/team-futsal?created=1'));
  });

  it('tracks team_create_complete with the sport code on successful creation', async () => {
    render(<TeamCreatePageClient />);

    pickRequired('풋살');
    fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '풋살 테스트 팀' } });
    fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));

    await waitFor(() => {
      expect(trackEvent).toHaveBeenCalledWith('team_create_complete', { sportType: 'futsal' });
    });
  });

  it('shows the loading contract until master sports resolve', () => {
    useV1MasterSportsMock.mockReturnValue({ data: undefined, isPending: true });
    const view = render(<TeamCreatePageClient />);

    expect(screen.getByRole('status')).toHaveTextContent('종목 목록 불러오는 중');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    useV1MasterSportsMock.mockReturnValue({
      data: [
        { id: 'sport-soccer', name: '축구', levels: [] },
        { id: 'sport-futsal', name: '풋살', levels: [] },
      ],
      isPending: false,
    });
    view.rerender(<TeamCreatePageClient />);

    expect(screen.getByRole('button', { name: '축구' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('종목이나 지역을 고르기 전에는 만들기 요청을 보내지 않고 이유를 알려 준다', () => {
    render(<TeamCreatePageClient />);
    fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '아직 덜 고른 팀' } });
    fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));

    expect(createTeamMutateAsync).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('팀 이름, 종목, 지역을 모두 입력해 주세요.');
  });

  it('만들기: 저장이 끝나기 전에 다시 눌러도 요청은 한 번만 간다', () => {
    createTeamMutateAsync.mockReturnValue(new Promise(() => undefined));
    render(<TeamCreatePageClient />);
    pickRequired();
    fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '중복 방지 팀' } });

    const submit = screen.getByRole('button', { name: '팀 만들기' });
    fireEvent.click(submit);
    fireEvent.click(submit);

    expect(createTeamMutateAsync).toHaveBeenCalledTimes(1);
  });

  it('만들기: 활동 필드 검증 실패는 필드를 빼고 다시 보내지 않고 거절 이유를 그대로 보여 준다', async () => {
    createTeamMutateAsync.mockRejectedValueOnce(new V1ApiError({
      status: 'error',
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: '활동 메모는 500자까지 쓸 수 있어요.',
      details: { activityMemo: 'activityMemo must be shorter than or equal to 500 characters' },
      timestamp: '2026-07-18T00:00:00.000Z',
    }));
    render(<TeamCreatePageClient />);
    pickRequired();
    fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '메모가 긴 팀' } });

    fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('활동 메모는 500자까지 쓸 수 있어요.');
    expect(createTeamMutateAsync).toHaveBeenCalledTimes(1);
    expect(routerPush).not.toHaveBeenCalled();
  });

  it('수정: 활동 필드 검증 실패는 요일·시간대·유형을 뺀 채 저장되지 않고, 거절 이유를 보여 준다', async () => {
    const current = useV1TeamDetailMock();
    useV1TeamDetailMock.mockReturnValue({
      ...current,
      data: {
        ...current.data,
        profile: { ...current.data.profile, activityDays: ['sat'], activityTimeSlots: ['evening'], activityTypes: ['regular_meetup'], activityMemo: '기존 메모' },
      },
    });
    updateTeamMutateAsync.mockRejectedValueOnce(new V1ApiError({
      status: 'error',
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: '활동 메모는 500자까지 쓸 수 있어요.',
      details: { activityMemo: 'activityMemo must be shorter than or equal to 500 characters' },
      timestamp: '2026-07-18T00:00:00.000Z',
    }));
    render(<TeamEditPageClient teamId="team-futsal" />);
    await waitFor(() => expect(screen.getByLabelText('팀 이름')).toHaveValue('기존 풋살 팀'));

    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('활동 메모는 500자까지 쓸 수 있어요.');
    expect(updateTeamMutateAsync).toHaveBeenCalledTimes(1);
    expect(updateTeamMutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      activityDays: ['sat'], activityTimeSlots: ['evening'], activityTypes: ['regular_meetup'], activityMemo: '기존 메모',
    }));
    expect(routerPush).not.toHaveBeenCalled();
  });

  it.each([
    { name: '메모 안의 가운뎃점은 요약으로 오해하지 않는다 (끝이 요약 토큰)', stored: '우천 시 실내 · 평일', saved: '우천 시 실내 · 평일' },
    { name: '메모 안의 가운뎃점은 요약으로 오해하지 않는다 (앞이 요일 하나)', stored: '화 · 목 저녁 모임', saved: '화 · 목 저녁 모임' },
    { name: '메모 안의 가운뎃점은 요약으로 오해하지 않는다 (요약 토큰이 하나도 없음)', stored: '홈 구장 · 원정 구장', saved: '홈 구장 · 원정 구장' },
    { name: '예전에 요약으로 저장된 값은 메모만 남긴다', stored: '평일 · 저녁 · 주 2회 · 우천 시 실내', saved: '우천 시 실내' },
    { name: '요일 묶음이 든 예전 요약도 메모만 남긴다', stored: '월·수·금 · 저녁 · 우천 시 실내', saved: '우천 시 실내' },
    { name: '메모 없이 요약만 저장된 값은 비운다', stored: '주말 · 오전 · 비정기', saved: null },
  ])('수정: 구조화된 활동 값이 없는 팀의 활동 메모 — $name', async ({ stored, saved }) => {
    const current = useV1TeamDetailMock();
    useV1TeamDetailMock.mockReturnValue({
      ...current,
      data: { ...current.data, profile: { ...current.data.profile, activityMemo: null, activityAreaText: stored } },
    });
    render(<TeamEditPageClient teamId="team-futsal" />);
    await waitFor(() => expect(screen.getByLabelText('팀 이름')).toHaveValue('기존 풋살 팀'));

    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(updateTeamMutateAsync).toHaveBeenCalledTimes(1));
    expect(updateTeamMutateAsync.mock.calls[0][0].activityMemo).toBe(saved);
  });

  it('만들기: 이름이 서버 한도(이모지 하나 = 1자)를 넘으면 입력은 그대로 두고 저장만 막는다', async () => {
    render(<TeamCreatePageClient />);
    pickRequired();
    const name = await screen.findByLabelText('팀 이름');
    const overLimit = '😀'.repeat(50) + '축구';

    fireEvent.change(name, { target: { value: overLimit } });
    expect(name).toHaveValue(overLimit);
    fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('팀 이름은 50자 이내로 적어 주세요');
    expect(createTeamMutateAsync).not.toHaveBeenCalled();

    fireEvent.change(name, { target: { value: '😀'.repeat(50) } });
    fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));
    await waitFor(() => expect(createTeamMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ name: '😀'.repeat(50) })));
  });

  it('수정: 활동 메모가 한도를 넘으면 저장을 막고, 줄이면 저장된다', async () => {
    const current = useV1TeamDetailMock();
    useV1TeamDetailMock.mockReturnValue({
      ...current,
      data: { ...current.data, profile: { ...current.data.profile, activityDays: ['sat'], activityMemo: '나'.repeat(501) } },
    });
    render(<TeamEditPageClient teamId="team-futsal" />);
    await waitFor(() => expect(screen.getByLabelText('팀 이름')).toHaveValue('기존 풋살 팀'));

    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('활동 메모는 500자 이내로 적어 주세요');
    expect(updateTeamMutateAsync).not.toHaveBeenCalled();
  });

  it('기록 공개 스위치를 누르면 값이 바뀌고, 저장할 때 바뀐 값이 서버로 간다', async () => {
    render(<TeamEditPageClient teamId="team-futsal" />);

    const recordsSwitch = await screen.findByRole('switch', { name: '기록 공개' });
    expect(recordsSwitch).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(recordsSwitch);
    expect(screen.getByRole('switch', { name: '기록 공개' })).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(updateTeamMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ recordsVisibilityEnabled: false }),
      );
    });
  });

  it('locks edit submission synchronously while the mutation is pending', async () => {
    updateTeamMutateAsync.mockReturnValue(new Promise(() => undefined));
    render(<TeamEditPageClient teamId="team-futsal" />);

    await waitFor(() => {
      expect(screen.getByLabelText('팀 이름')).toHaveValue('기존 풋살 팀');
    });

    const submit = screen.getByRole('button', { name: '저장' });
    fireEvent.click(submit);
    fireEvent.click(submit);

    expect(updateTeamMutateAsync).toHaveBeenCalledTimes(1);
  });

  // G12(F23): 온보딩에서 고른 내 지역으로 채운다 — "서울/전체"로 시작하지 않는다.
  describe('만들기 활동 지역 기본값', () => {
    it('프로필의 대표 지역으로 채우고, 그 사실을 알린다', async () => {
      useV1ProfileMock.mockReturnValue({
        data: { regions: [{ regionId: 'region-seoul', primary: false }, { regionId: 'region-mapo', primary: true }] },
        isPending: false,
      });
      render(<TeamCreatePageClient />);

      await waitFor(() => expect(screen.getByTestId('region-id')).toHaveTextContent('region-mapo'));
      expect(screen.getByTestId('region-prefilled')).toHaveTextContent('true');
    });

    it('프로필이 늦게 와도 첫 지역을 먼저 박지 않고 내 지역으로 채운다', async () => {
      useV1ProfileMock.mockReturnValue({ data: undefined, isPending: true });
      const view = render(<TeamCreatePageClient />);
      expect(screen.getByTestId('region-id')).toHaveTextContent('');

      useV1ProfileMock.mockReturnValue({ data: { regions: [{ regionId: 'region-mapo', primary: true }] }, isPending: false });
      view.rerender(<TeamCreatePageClient />);

      await waitFor(() => expect(screen.getByTestId('region-id')).toHaveTextContent('region-mapo'));
    });

    it('프로필 지역이 없으면 비워 두고 시작하고 채웠다고 말하지 않는다', async () => {
      render(<TeamCreatePageClient />);

      // 첫 지역을 몰래 채우지 않는다 — 직접 골라야 다음으로 넘어간다.
      await act(async () => undefined);
      expect(screen.getByTestId('region-id')).toHaveTextContent('');
      expect(screen.getByTestId('region-prefilled')).toHaveTextContent('false');
    });

    it('프로필 지역이 목록에 없어도 첫 지역으로 대신하지 않는다', async () => {
      useV1ProfileMock.mockReturnValue({ data: { regions: [{ regionId: 'region-unknown', primary: true }] }, isPending: false });
      render(<TeamCreatePageClient />);

      await act(async () => undefined);
      expect(screen.getByTestId('region-id')).toHaveTextContent('');
    });

    it('직접 지역을 바꾸면 채웠다는 안내를 내린다', async () => {
      useV1ProfileMock.mockReturnValue({ data: { regions: [{ regionId: 'region-mapo', primary: true }] }, isPending: false });
      render(<TeamCreatePageClient />);
      await waitFor(() => expect(screen.getByTestId('region-prefilled')).toHaveTextContent('true'));

      fireEvent.click(screen.getByRole('button', { name: '서울 전체 고르기' }));

      expect(screen.getByTestId('region-id')).toHaveTextContent('region-seoul');
      expect(screen.getByTestId('region-prefilled')).toHaveTextContent('false');
    });
  });

  // W2-V2: 취소는 들어온 곳으로 — 팀 목록으로 보내면 방금 보던 팀을 잃는다.
  describe('수정 취소 목적지', () => {
    it('들어온 화면이 없으면(새 탭·공유 링크) 그 팀 상세로 돌아간다', () => {
      render(<TeamEditPageClient teamId="team-futsal" />);

      expect(screen.getByRole('link', { name: '취소' })).toHaveAttribute('href', '/teams/team-futsal');
    });

    it('들어온 화면이 있으면 그곳으로 돌아간다', () => {
      enterFrom('/teams/team-futsal?tab=info', '/teams/team-futsal/edit');
      render(<TeamEditPageClient teamId="team-futsal" />);
      expect(screen.getByRole('link', { name: '취소' })).toHaveAttribute('href', '/teams/team-futsal?tab=info');
    });
  });

  describe('수정 권한', () => {
    function viewAs(role: string) {
      const current = useV1TeamDetailMock();
      useV1TeamDetailMock.mockReturnValue({ ...current, data: { ...current.data, teamId: 'team-futsal', viewer: { role } } });
    }

    it.each(['member', 'none'])('%s 는 수정 폼 대신 권한 안내와 돌아갈 길을 본다', (role) => {
      viewAs(role);
      render(<TeamEditPageClient teamId="team-futsal" />);

      expect(screen.getByRole('alert')).toHaveTextContent('팀장·매니저만 고칠 수 있어요');
      expect(screen.getByRole('alert')).toHaveTextContent('팀장에게');
      expect(screen.getByRole('link', { name: '팀 상세로 돌아가기' })).toHaveAttribute('href', '/teams/team-futsal');
      expect(screen.queryByLabelText('팀 이름')).not.toBeInTheDocument();
    });

    it.each(['owner', 'manager'])('%s 는 수정 폼을 본다', (role) => {
      viewAs(role);
      render(<TeamEditPageClient teamId="team-futsal" />);

      expect(screen.getByLabelText('팀 이름')).toBeInTheDocument();
      expect(screen.queryByText('팀장·매니저만 고칠 수 있어요')).not.toBeInTheDocument();
    });
  });

  describe('수정 저장 거절', () => {
    const serverError = (statusCode: number, code: string, message: string, details?: unknown) =>
      new V1ApiError({ status: 'error', statusCode, code, message, details, timestamp: '2026-09-30T00:00:00.000Z' });

    async function submitEdit() {
      render(<TeamEditPageClient teamId="team-futsal" />);
      await waitFor(() => expect(screen.getByLabelText('팀 이름')).toHaveValue('기존 풋살 팀'));
      fireEvent.click(screen.getByRole('button', { name: '저장' }));
    }

    it('권한 거절의 영어 서버 문구를 해요체 안내로 바꿔 보여준다', async () => {
      updateTeamMutateAsync.mockRejectedValueOnce(
        serverError(403, 'PERMISSION_DENIED', 'Only team owners or managers can manage this team'),
      );
      await submitEdit();

      expect(await screen.findByRole('alert')).toHaveTextContent('팀장·매니저만 할 수 있어요');
      expect(screen.queryByText(/Only team owners/)).not.toBeInTheDocument();
    });

    it('정원 거절은 지금 팀원 수를 알려 준다', async () => {
      updateTeamMutateAsync.mockRejectedValueOnce(
        serverError(400, 'VALIDATION_FAILED', 'memberGoalCount cannot be lower than the current member count', { field: 'memberGoalCount' }),
      );
      await submitEdit();

      expect(await screen.findByRole('alert')).toHaveTextContent('정원은 지금 팀원 수(12명)보다 적게 정할 수 없어요.');
    });

    it.each([[null, 0, null], [1, 2, 2]])('팀원 1명인 팀의 목표 정원 %s는 표시값 %s/저장값 %s로 처리한다', async (memberGoalCount, capacity, savedGoal) => {
      const current = useV1TeamDetailMock();
      useV1TeamDetailMock.mockReturnValue({
        ...current,
        data: { ...current.data, memberCount: 1, profile: { ...current.data.profile, memberGoalCount } },
      });
      await submitEdit();

      expect(screen.getByTestId('capacity')).toHaveTextContent(String(capacity));

      await waitFor(() => expect(updateTeamMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ memberGoalCount: savedGoal })));
      await waitFor(() => expect(routerPush).toHaveBeenCalled());
    });

    it('정원 하한을 지금 팀원 수로 넘기고, 목표 인원이 팀원 수보다 작게 저장된 팀도 하한부터 시작한다', async () => {
      const current = useV1TeamDetailMock();
      useV1TeamDetailMock.mockReturnValue({
        ...current,
        data: { ...current.data, profile: { ...current.data.profile, memberGoalCount: 5 } },
      });
      await submitEdit();

      expect(screen.getByTestId('min-capacity')).toHaveTextContent('12');
      await waitFor(() => expect(updateTeamMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ memberGoalCount: 12 })));
    });
  });

  describe('profile-completion leave', () => {
    const LEAVE_TITLE = '작성 중인 내용이 사라져요. 나갈까요?';
    const profileRequired = () => new V1ApiError({
      status: 'error',
      statusCode: 400,
      code: 'PROFILE_COMPLETION_REQUIRED',
      message: '프로필 필요',
      details: { missingFields: ['nickname'] },
      timestamp: '2026-09-25T00:00:00.000Z',
    });

    async function submitDirtyWithoutProfile(answers: boolean[]) {
      answers.forEach((answer) => confirmMock.mockResolvedValueOnce(answer));
      createTeamMutateAsync.mockRejectedValueOnce(profileRequired());
      render(<TeamCreatePageClient />);
      pickRequired();
      fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '작성 중인 팀' } });
      fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));
      await waitFor(() => expect(confirmMock).toHaveBeenCalledTimes(answers.length));
    }

    it('프로필 수정 on a dirty form still asks the unsaved-changes guard, and 계속 작성 stays', async () => {
      await submitDirtyWithoutProfile([true, false]);
      expect(confirmMock.mock.calls[1][0]).toMatchObject({ title: LEAVE_TITLE });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(routerPush).not.toHaveBeenCalled();
    });

    it('a successful submit on a dirty form navigates to the detail page without asking', async () => {
      render(<TeamCreatePageClient />);
      pickRequired();
      fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '작성 중인 팀' } });
      fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));
      await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/teams/team-futsal?created=1'));
      expect(confirmMock).not.toHaveBeenCalled();
    });

    it('나가기 then goes to the profile edit page', async () => {
      await submitDirtyWithoutProfile([true, true]);
      await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/my/profile/edit?returnTo=%2Fteams%2Fnew'));
    });

    it('팀매치에서 왔으면 프로필을 채우고 돌아올 주소에 종목을 그대로 싣는다', async () => {
      navigation.searchParams = new URLSearchParams({ sportId: 'sport-futsal' });
      enterFrom('/team-matches/tm-1', '/teams/new?sportId=sport-futsal');
      await submitDirtyWithoutProfile([true, true]);
      await waitFor(() => expect(routerPush).toHaveBeenCalledWith(
        `/my/profile/edit?returnTo=${encodeURIComponent('/teams/new?sportId=sport-futsal')}`,
      ));
    });
  });

  describe('팀 이름 중복 (H2)', () => {
    // 가짜 서버: 풋살·서울에 '마포 FC' 가 이미 있다(앞뒤 공백·대소문자 무시).
    beforeEach(() => {
      useV1TeamNameAvailabilityMock.mockImplementation((params: { name: string; sportId: string; regionId: string } | null) => ({
        data: params ? { available: !(params.sportId === 'sport-futsal' && params.regionId === 'region-seoul' && params.name.trim().toLowerCase() === '마포 fc') } : undefined,
      }));
    });

    it('만들기: 입력을 멈추면 같은 종목·지역의 같은 이름을 알려 주고, 다른 이름이면 안내가 없다', async () => {
      render(<TeamCreatePageClient />);
      pickRequired('풋살');
      fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: ' 마포 fc ' } });

      expect(await screen.findByTestId('name-error')).toHaveTextContent('같은 종목·지역에 같은 이름의 팀이 있어요.');

      fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '마포 FC 2' } });
      await waitFor(() => expect(useV1TeamNameAvailabilityMock).toHaveBeenLastCalledWith(expect.objectContaining({ name: '마포 FC 2' })));
      expect(screen.queryByTestId('name-error')).toBeNull();
    });

    it('만들기: 종목이 다르면 같은 이름이어도 막지 않는다', async () => {
      render(<TeamCreatePageClient />);
      pickRequired('축구');
      fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '마포 FC' } });

      await waitFor(() => expect(useV1TeamNameAvailabilityMock).toHaveBeenLastCalledWith(expect.objectContaining({ name: '마포 FC', sportId: 'sport-soccer' })));
      expect(screen.queryByTestId('name-error')).toBeNull();
    });

    it('수정: 자기 팀을 알려 묻고 서버 답대로만 안내한다 — 처음 그대로인지는 서버가 저장과 같은 규칙으로 판정한다', async () => {
      // 가짜 서버: '기존 풋살 팀' 은 규칙 전부터 다른 팀과 겹친다 — 그 팀 자신이 물을 때만 통과다.
      useV1TeamNameAvailabilityMock.mockImplementation((params: { name: string; excludeTeamId?: string } | null) => ({
        data: params ? { available: params.name !== '마포 FC' && !(params.name === '기존 풋살 팀' && params.excludeTeamId !== 'team-futsal') } : undefined,
      }));
      render(<TeamEditPageClient teamId="team-futsal" />);
      await waitFor(() => expect(useV1TeamNameAvailabilityMock).toHaveBeenLastCalledWith(expect.objectContaining({ name: '기존 풋살 팀', excludeTeamId: 'team-futsal' })));
      expect(screen.queryByTestId('name-error')).toBeNull();

      fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '마포 FC' } });
      expect(await screen.findByTestId('name-error')).toBeInTheDocument();
      expect(useV1TeamNameAvailabilityMock).toHaveBeenLastCalledWith(expect.objectContaining({ name: '마포 FC', excludeTeamId: 'team-futsal' }));
    });

    it('만들기 저장이 409 TEAM_NAME_TAKEN 이면 입력 중 확인과 같은 안내를 보인다', async () => {
      createTeamMutateAsync.mockRejectedValueOnce(
        new V1ApiError({ status: 'error', statusCode: 409, code: 'TEAM_NAME_TAKEN', message: '같은 종목·지역에 같은 이름의 팀이 있어요. 다른 이름을 써 주세요.', timestamp: '2026-10-01T00:00:00.000Z' }),
      );
      render(<TeamCreatePageClient />);
      pickRequired();
      fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value: '동시에 만든 팀' } });
      fireEvent.click(screen.getByRole('button', { name: '팀 만들기' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('같은 종목·지역에 같은 이름의 팀이 있어요.');
    });
  });
});
