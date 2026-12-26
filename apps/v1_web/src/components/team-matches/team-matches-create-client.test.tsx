import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readExpiringDraft, writeExpiringDraft } from '@/lib/expiring-draft';
import { trackEvent } from '@/lib/analytics';
import { toKstDateString } from '@/lib/kst-calendar';
import type { TeamMatchCreateViewModel } from './team-matches.types';
import { draftFromTeamMatchEdit, TeamMatchCreatePageClient, TeamMatchEditPageClient } from './team-matches-create-client';
import { buildTeamMatchPayloadResult } from './team-matches.validation';
import { getTeamMatchCreateViewModel } from './team-matches.view-model';

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const {
  createTeamMatchMutate,
  routerPush,
  routerReplace,
  uploadImagesMutateAsync,
  confirmMock,
  updateTeamMatchMutate,
  cancelTeamMatchMutate,
  teamMatchEditData,
  myTeamsMock,
} = vi.hoisted(() => ({
  myTeamsMock: {
    data: [
      {
        teamId: 'team-1',
        membershipId: 'member-1',
        name: '다이나믹 FS',
        role: 'owner',
        status: 'active',
        logoUrl: null,
        sport: { sportId: 'sport-futsal', name: '풋살' },
        region: null,
        memberCount: 14,
        canManage: true,
        canCreateTeamMatch: true,
        detailRoute: '/teams/team-1',
        manageRoute: '/teams/team-1',
      },
    ] as Array<Record<string, unknown>>,
  },
  createTeamMatchMutate: vi.fn(),
  routerPush: vi.fn(),
  routerReplace: vi.fn(),
  uploadImagesMutateAsync: vi.fn(),
  confirmMock: vi.fn(),
  updateTeamMatchMutate: vi.fn(),
  cancelTeamMatchMutate: vi.fn(),
  // useEffect(..., [editQuery.data])가 참조로 비교하므로, 매 렌더마다 새 객체를 돌려주면
  // 훅이 재실행 → setDraft → 리렌더 → 훅 재실행의 무한 루프에 빠진다. 안정적인 참조 하나를
  // 모듈 스코프에 고정해 실제 React Query의 캐시된 참조 안정성을 흉내낸다.
  teamMatchEditData: {
    teamMatchId: 'team-match-edit-1',
    editable: true,
    lockedReason: null, rulesEditable: false, rulesLockedReason: 'COMPETITION_CONFIG_REQUIRED' as const, competitionConfigVersionId: null,
    form: { periods: null,
      hostTeamId: 'team-1',
      sportId: 'sport-futsal',
      regionId: 'region-gangnam',
      title: '수정 중인 팀매치',
      imageUrl: null,
      startsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      manualPlaceName: '한강 풋살장',
    },
    status: 'recruiting',
    version: 'v1',
  },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush, replace: routerReplace }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/components/v1-ui/confirm-modal', () => ({
  useConfirm: () => ({ confirm: confirmMock, confirmWithReason: confirmMock, ConfirmModal: null }),
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1MyTeams: () => ({ data: myTeamsMock.data }),
  useV1MasterSports: () => ({
    data: [{ id: 'sport-futsal', code: 'futsal', name: '풋살', levels: [] }],
  }),
  useV1MasterRegions: () => ({
    data: [
      {
        id: 'region-seoul',
        code: 'seoul',
        name: '서울',
        parentId: null,
        level: 1,
        children: [
          { id: 'region-gangnam', code: 'gangnam', name: '강남구', parentId: 'region-seoul', level: 2 },
        ],
      },
    ],
  }),
  useV1CreateTeamMatch: () => ({ mutate: createTeamMatchMutate, isPending: false }),
  useV1UploadImages: () => ({ mutateAsync: uploadImagesMutateAsync, isPending: false }),
  useV1TeamMatchRuleOptions: () => ({ data: { hostTeamId: 'team-1', sportId: 'sport-futsal', competitionConfigVersionId: 'fixture-config',
    periods: [{ code: 'FIRST_HALF', label: '전반', durationMinutes: 17, extraTime: false }, { code: 'SECOND_HALF', label: '후반', durationMinutes: 19, extraTime: false }],
    twoPeriodDefaults: [{ code: 'FIRST_HALF', label: '전반', durationMinutes: 17, extraTime: false }, { code: 'SECOND_HALF', label: '후반', durationMinutes: 19, extraTime: false }],
  }, isLoading: false, isFetching: false, isError: false, isSuccess: true, refetch: vi.fn() }),
  useV1TeamRecentVenues: () => ({ data: undefined }),
  useV1PlaceSearch: () => ({ data: undefined, error: null, isFetching: false, isError: false, refetch: vi.fn() }),
  useV1PublicKakaoMapsKey: () => ({ data: undefined }),
  useV1TeamMatchEdit: () => ({ data: teamMatchEditData, isError: false, isLoading: false }),
  useV1UpdateTeamMatch: () => ({ mutate: updateTeamMatchMutate, isPending: false }),
  useV1CancelTeamMatch: () => ({ mutate: cancelTeamMatchMutate, isPending: false }),
}));

vi.mock('./team-matches-page', () => ({
  TeamMatchCreatePageView: ({ model }: { model: TeamMatchCreateViewModel }) => {
    const form = model.form;
    if (!form) return null;
    return (
      <div>
        <label htmlFor="title">제목</label>
        <input id="title" value={model.draft.title} onChange={(event) => form.onFieldChange('title', event.target.value)} />
        <label htmlFor="venue">장소</label>
        <input id="venue" value={model.draft.place?.name ?? ''} onChange={(event) => form.onFieldChange('place', event.target.value ? { kind: 'manual', name: event.target.value } : null)} />
        <label htmlFor="date">날짜</label>
        <input id="date" value={model.draft.date} onChange={(event) => form.onFieldChange('date', event.target.value)} />
        <label htmlFor="startTime">시작 시간</label>
        <input
          id="startTime"
          value={model.draft.startTime}
          onChange={(event) => form.onFieldChange('startTime', event.target.value)}
        />
        <label htmlFor="image">대표 이미지</label>
        <input
          id="image"
          type="file"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (file && form.uploadImage) form.onFieldChange('imageUrl', await form.uploadImage(file));
          }}
        />
        {model.teams.map((team) => (
          <button key={team.name} type="button" aria-pressed={team.selected} disabled={team.disabled} onClick={() => form.onSelectTeam(team.name)}>
            {team.name}
          </button>
        ))}
        <button type="button" disabled={form.submitting} onClick={form.onSubmit}>
          {form.imageUploading ? '이미지 업로드 중' : '팀매치 만들기'}
        </button>
        {form.onCancel ? (
          <button type="button" onClick={form.onCancel}>
            팀매치 취소
          </button>
        ) : null}
      </div>
    );
  },
}));

describe('TeamMatchCreatePageClient — GA events', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    writeExpiringDraft('teameet:v1:team-match-draft:v4', { ...getTeamMatchCreateViewModel('confirm').draft,
      rules: { hostTeamId: 'team-1', sportId: 'sport-futsal', competitionConfigVersionId: 'fixture-config', mode: 'custom',
        periods: [{ durationMinutes: 17 }, { durationMinutes: 19 }], confirmed: true } });
    createTeamMatchMutate.mockImplementation((_payload, { onSuccess }) => {
      onSuccess({ teamMatchId: 'team-match-new', detailRoute: '/team-matches/team-match-new' });
    });
    uploadImagesMutateAsync.mockResolvedValue({ urls: ['/uploads/team-match-cover.webp'] });
  });

  it('fires team_match_create_complete after a successful create', async () => {
    render(<TeamMatchCreatePageClient step="confirm" />);

    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + 7);
    const dateInput = futureDate.toISOString().slice(0, 10);

    await waitFor(() => {
      expect(screen.getByLabelText('제목')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '주말 팀매치' } });
    fireEvent.change(screen.getByLabelText('장소'), { target: { value: '한강 풋살장' } });
    fireEvent.change(screen.getByLabelText('날짜'), { target: { value: dateInput } });
    fireEvent.change(screen.getByLabelText('시작 시간'), { target: { value: '18:00' } });

    fireEvent.click(screen.getByRole('button', { name: '팀매치 만들기' }));

    await waitFor(() => {
      expect(createTeamMatchMutate).toHaveBeenCalled();
    });
    expect(createTeamMatchMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        hostTeamId: 'team-1',
        sportId: 'sport-futsal',
        regionId: 'region-gangnam',
        title: '주말 팀매치',
        manualPlaceName: '한강 풋살장',
        imageUrl: null,
      }),
      expect.any(Object),
    );
    expect(trackEvent).toHaveBeenCalledWith('team_match_create_complete', {});
  });

  it('submits the uploaded image URL for the selected host team', async () => {
    render(<TeamMatchCreatePageClient step="confirm" />);
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + 7);

    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '이미지 팀매치' } });
    fireEvent.change(screen.getByLabelText('장소'), { target: { value: '풋살장' } });
    fireEvent.change(screen.getByLabelText('날짜'), { target: { value: futureDate.toISOString().slice(0, 10) } });
    fireEvent.change(screen.getByLabelText('시작 시간'), { target: { value: '19:00' } });
    fireEvent.change(screen.getByLabelText('대표 이미지'), {
      target: { files: [new File(['image'], 'team-cover.webp', { type: 'image/webp' })] },
    });

    await waitFor(() => expect(uploadImagesMutateAsync).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: '팀매치 만들기' }));

    await waitFor(() => {
      expect(createTeamMatchMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          hostTeamId: 'team-1',
          imageUrl: '/uploads/team-match-cover.webp',
        }),
        expect.any(Object),
      );
    });
  });

  it('does not create with an empty image URL while the selected image is still uploading', async () => {
    let finishUpload!: (value: { urls: string[] }) => void;
    uploadImagesMutateAsync.mockImplementation(() => new Promise((resolve) => { finishUpload = resolve; }));
    render(<TeamMatchCreatePageClient step="confirm" />);

    fireEvent.change(screen.getByLabelText('대표 이미지'), {
      target: { files: [new File(['image'], 'slow-cover.webp', { type: 'image/webp' })] },
    });

    await waitFor(() => expect(screen.getByRole('button', { name: '이미지 업로드 중' })).toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: '이미지 업로드 중' }));
    expect(createTeamMatchMutate).not.toHaveBeenCalled();

    await act(async () => finishUpload({ urls: ['/uploads/slow-cover.webp'] }));
    await waitFor(() => expect(screen.getByRole('button', { name: '팀매치 만들기' })).toBeEnabled());
  });
});

describe('TeamMatchCreatePageClient — team preselected by ?teamId=', () => {
  const teamRow = (teamId: string, name: string, canCreateTeamMatch = true) => ({
    teamId, membershipId: `member-${teamId}`, name, role: canCreateTeamMatch ? 'owner' : 'member', status: 'active', logoUrl: null,
    sport: { sportId: 'sport-futsal', name: '풋살' }, region: null, memberCount: 10, canManage: canCreateTeamMatch, canCreateTeamMatch,
    detailRoute: `/teams/${teamId}`, manageRoute: `/teams/${teamId}`,
  });
  const defaultTeams = myTeamsMock.data;
  const pressed = () => screen.getAllByRole('button', { pressed: true }).map((button) => button.textContent);

  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/team-matches/new/team');
    myTeamsMock.data = [teamRow('team-1', '첫 팀'), teamRow('team-2', '둘째 팀'), teamRow('team-3', '선수 팀', false)];
  });
  afterEach(() => {
    cleanup();
    myTeamsMock.data = defaultTeams;
    window.history.replaceState(null, '', '/');
  });

  it('keeps the first creatable team as the default when no team is requested', async () => {
    render(<TeamMatchCreatePageClient step="team" />);
    await waitFor(() => expect(pressed()).toEqual(['첫 팀']));
  });

  it('selects the requested team instead of the first one, and carries it to the next step', async () => {
    window.history.replaceState(null, '', '/team-matches/new/team?teamId=team-2');
    const first = render(<TeamMatchCreatePageClient step="team" />);
    await waitFor(() => expect(pressed()).toEqual(['둘째 팀']));
    expect(window.location.search).toBe('');

    first.unmount();
    render(<TeamMatchCreatePageClient step="sport" />);
    await waitFor(() => expect(pressed()).toEqual(['둘째 팀']));
  });

  it('restores a team picked after arriving instead of the requested one on refresh', async () => {
    window.history.replaceState(null, '', '/team-matches/new/team?teamId=team-2');
    const first = render(<TeamMatchCreatePageClient step="team" />);
    await waitFor(() => expect(pressed()).toEqual(['둘째 팀']));

    fireEvent.click(screen.getByRole('button', { name: '첫 팀' }));
    await waitFor(() => expect(pressed()).toEqual(['첫 팀']));

    first.unmount();
    render(<TeamMatchCreatePageClient step="team" />);
    await waitFor(() => expect(pressed()).toEqual(['첫 팀']));
  });

  it.each([
    ['a team the user cannot create matches for', 'team-3'],
    ['a team that is not the user\'s', 'team-unknown'],
  ])('preselects nothing for %s — never another team', async (_name, teamId) => {
    window.history.replaceState(null, '', `/team-matches/new/team?teamId=${teamId}`);
    render(<TeamMatchCreatePageClient step="team" />);
    await waitFor(() => expect(screen.getByRole('button', { name: '둘째 팀' })).toBeInTheDocument());
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryAllByRole('button', { pressed: true })).toEqual([]);
    expect(window.location.search).toBe('');
  });
});

describe('team match edit hydration', () => {
  it('저장된 시각을 KST 벽시계 날짜·시간으로 펼친다 (브라우저 TZ=UTC 라도)', () => {
    const draft = draftFromTeamMatchEdit({
      teamMatchId: 'team-match-kst',
      editable: true,
      lockedReason: null, rulesEditable: false, rulesLockedReason: 'COMPETITION_CONFIG_REQUIRED' as const, competitionConfigVersionId: null,
      form: { periods: null,
        hostTeamId: 'team-real',
        sportId: 'sport-futsal',
        regionId: 'region-gangnam',
        title: 'KST 팀매치',
        imageUrl: null,
        startsAt: '2026-10-20T10:00:00.000Z',
        endsAt: '2026-10-20T16:00:00.000Z',
        deadlineAt: '2026-10-18T14:59:00.000Z',
        manualPlaceName: '장소',
      },
      status: 'recruiting',
      version: '2026-10-01T00:00:00.000Z',
    });

    expect(draft).toMatchObject({
      date: '2026-10-20',
      startTime: '19:00',
      endDate: '2026-10-21',
      endTime: '01:00',
      deadlineDate: '2026-10-18',
      deadlineTime: '23:59',
    });
  });

  it('keeps the route entity image empty when the API stores null', () => {
    const startsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const draft = draftFromTeamMatchEdit({
      teamMatchId: 'team-match-real',
      editable: true,
      lockedReason: null, rulesEditable: false, rulesLockedReason: 'COMPETITION_CONFIG_REQUIRED' as const, competitionConfigVersionId: null,
      form: { periods: null,
        hostTeamId: 'team-real',
        sportId: 'sport-futsal',
        regionId: 'region-gangnam',
        title: '실제 팀매치',
        imageUrl: null,
        startsAt,
        manualPlaceName: '실제 장소',
      },
      status: 'recruiting',
      version: new Date().toISOString(),
    });

    expect(draft.imageUrl).toBe('');
  });

  it('keeps the stored image, place, address, and deadline in the edit payload', () => {
    const startsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    startsAt.setHours(19, 0, 0, 0);
    const deadlineAt = new Date(startsAt.getTime() - 24 * 60 * 60 * 1000);
    const edit = {
      teamMatchId: 'team-match-image', editable: true, lockedReason: null, rulesEditable: false, rulesLockedReason: 'COMPETITION_CONFIG_REQUIRED' as const, competitionConfigVersionId: null,
      form: { periods: null,
        hostTeamId: 'team-1', sportId: 'sport-futsal', regionId: 'region-gangnam',
        title: '이미지 팀매치', imageUrl: '/uploads/team-match-cover.webp',
        listImageUrl: '/uploads/team-match-list.webp',
        startsAt: startsAt.toISOString(), deadlineAt: deadlineAt.toISOString(),
        manualPlaceName: '잠실 풋살파크', addressText: '서울 송파구 올림픽로 25',
      },
      status: 'recruiting' as const, version: new Date().toISOString(),
    };
    const draft = draftFromTeamMatchEdit(edit);
    const payload = buildTeamMatchPayloadResult(draft, 'team-1', 'sport-futsal', 'region-gangnam').payload;

    expect(draft).toMatchObject({
      imageUrl: '/uploads/team-match-cover.webp',
      listImageUrl: '/uploads/team-match-list.webp',
      place: { kind: 'manual', name: '잠실 풋살파크', address: '서울 송파구 올림픽로 25' },
    });
    expect(payload).toMatchObject({
      imageUrl: '/uploads/team-match-cover.webp',
      listImageUrl: '/uploads/team-match-list.webp',
      manualPlaceName: '잠실 풋살파크',
      addressText: '서울 송파구 올림픽로 25',
      deadlineAt: deadlineAt.toISOString(),
    });
  });

  // Regression: the legacy formatNote write used
  // [grade, format, style, uniform].filter(Boolean).join(' · ') — a blank field is
  // dropped, not left as an empty slot, so every later field shifts left by one. A
  // 3-segment rulesText can't be trusted to be [grade,format,style] just because it has
  // 3 parts; it's just as likely [grade,style,uniform] (format left blank at creation).
  // Reading it positionally anyway would put a style/uniform value under the wrong label
  // (e.g. show '친선' as the match format when it was actually the style).
  it('does not misassign an ambiguous legacy rulesText onto format/uniform — keeps it under style instead', () => {
    const startsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const draft = draftFromTeamMatchEdit({
      teamMatchId: 'team-match-legacy-mid-blank',
      editable: true,
      lockedReason: null, rulesEditable: false, rulesLockedReason: 'COMPETITION_CONFIG_REQUIRED' as const, competitionConfigVersionId: null,
      form: { periods: null,
        hostTeamId: 'team-real',
        sportId: 'sport-futsal',
        regionId: 'region-gangnam',
        title: '레거시 팀매치',
        startsAt,
        manualPlaceName: '레거시 장소',
        // 원래 grade='B', format=''(비움), style='친선', uniform='파랑'으로 저장됐던 row —
        // 구조화 컬럼(matchFormat/matchStyle/uniformColor)은 모두 비어 있어 legacy 분기를 탄다.
        rulesText: 'B · 친선 · 파랑',
      },
      status: 'recruiting',
      version: new Date().toISOString(),
    });

    // format/uniform은 실제로 무엇이었는지 알 수 없으므로 값을 지어내지 않는다 —
    // '친선'이 경기방식으로, '파랑'이 스타일로 잘못 배정되면 안 된다.
    expect(draft.format).toBe('');
    expect(draft.uniform).toBe('');
    // 대신 원본 세그먼트를 전부 style에 그대로 보존한다.
    expect(draft.style).toEqual(['B', '친선', '파랑']);
  });

  it('maps a removed edit image to null instead of a fallback image', () => {
    const startsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const draft = { ...getTeamMatchCreateViewModel('edit').draft, title: '이미지 제거', imageUrl: '', place: { kind: 'manual' as const, name: '잠실' }, date: startsAt.toISOString().slice(0, 10), startTime: '19:00' };

    expect(buildTeamMatchPayloadResult(draft, 'team-1', 'sport-futsal', 'region-gangnam').payload?.imageUrl).toBeNull();
  });
});

describe('team-match place payload', () => {
  const future = () => {
    const start = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    return { date: toKstDateString(start), startTime: '18:00' };
  };
  const baseDraft = () => ({ ...getTeamMatchCreateViewModel('place-time').draft, title: '장소 팀매치', ...future() });
  const build = (place: ReturnType<typeof baseDraft>['place']) =>
    buildTeamMatchPayloadResult({ ...baseDraft(), place }, 'team-1', 'sport-futsal', 'region-gangnam').payload;

  it('검색으로 고른 장소는 이름·주소와 좌표·provider 를 함께 보낸다', () => {
    expect(build({ kind: 'picked', name: '망원한강공원 풋살장', address: '서울 마포구 마포나루길 467', latitude: 37.5558, longitude: 126.8985, provider: 'kakao', providerPlaceId: 'k-1' })).toMatchObject({
      manualPlaceName: '망원한강공원 풋살장',
      addressText: '서울 마포구 마포나루길 467',
      placeLatitude: 37.5558,
      placeLongitude: 126.8985,
      placeProvider: 'kakao',
      placeProviderId: 'k-1',
    });
  });

  it('직접 입력한 장소는 이름만 보내고 좌표 필드를 싣지 않는다', () => {
    const payload = build({ kind: 'manual', name: '동네 운동장' });
    expect(payload).toMatchObject({ manualPlaceName: '동네 운동장' });
    for (const key of ['placeLatitude', 'placeLongitude', 'placeProvider', 'placeProviderId']) expect(payload).not.toHaveProperty(key);
  });

  it('장소가 비어 있으면 payload 를 만들지 않는다', () => {
    expect(build(null)).toBeUndefined();
  });

  it('좌표가 있는 수정 응답은 핀이 있는 장소로, 없는 옛 응답은 직접 입력 장소로 복원한다', () => {
    const form = { ...teamMatchEditData.form, manualPlaceName: '망원한강공원 풋살장', addressText: '서울 마포구 마포나루길 467' };
    expect(draftFromTeamMatchEdit({ ...teamMatchEditData, status: 'recruiting' as const, form: { ...form, placeLatitude: 37.5558, placeLongitude: 126.8985, placeProvider: 'kakao', placeProviderId: 'k-1' } }).place)
      .toMatchObject({ kind: 'picked', providerPlaceId: 'k-1' });
    expect(draftFromTeamMatchEdit({ ...teamMatchEditData, status: 'recruiting' as const, form }).place)
      .toEqual({ kind: 'manual', name: '망원한강공원 풋살장', address: '서울 마포구 마포나루길 467' });
  });
});

describe('team-match deadline payload', () => {
  it('sends the selected application deadline before the match start', () => {
    const draft = getTeamMatchCreateViewModel('place-time').draft;
    const start = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const startDate = toKstDateString(start);
    const deadlineDate = toKstDateString(new Date(start.getTime() - 24 * 60 * 60 * 1000));
    const payload = buildTeamMatchPayloadResult(
      {
        ...draft,
        title: '마감 시간이 있는 팀매치',
        place: { kind: 'manual' as const, name: '한강 풋살장' },
        date: startDate,
        startTime: '18:00',
        endTime: '20:00',
        deadlineDate,
        deadlineTime: '18:00',
      },
      'team-1',
      'sport-futsal',
      'region-gangnam',
    ).payload;

    // 입력은 KST 벽시계 — 브라우저(TZ=UTC 러너)가 아니라 +09:00 으로 해석한다.
    expect(payload?.startsAt).toBe(new Date(`${startDate}T18:00:00+09:00`).toISOString());
    expect(payload?.deadlineAt).toBe(new Date(`${deadlineDate}T18:00:00+09:00`).toISOString());
  });
});

describe('team-match draft date normalization — step round-trip', () => {
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  // Regression: usePersistedDraft가 마운트마다(위저드 스텝은 각각 별도 라우트라
  // '이전' 버튼만 눌러도 재마운트된다) normalizeDraftDate를 재평가한다. 이 함수가 빈
  // startTime을 18:00으로 가정해 "지난 초안"을 판정하면, 사용자가 오늘 날짜를 고르고
  // 아직 시작 시간을 안 넣은 채 18시 이후에 스텝을 왕복하기만 해도 날짜가 조용히
  // 일주일 뒤로 리셋된다 — 사용자가 만료된 초안을 복원한 게 아니라 같은 세션 안에서다.
  it('오늘 날짜 + 빈 시작시간으로 저장된 초안은 18시 이후 재마운트돼도 날짜를 유지한다', async () => {
    vi.useFakeTimers();
    // 2026-08-27 20:00 KST
    vi.setSystemTime(new Date('2026-08-27T11:00:00.000Z'));

    const todayDate = '2026-08-27';
    window.localStorage.setItem(
      'teameet:v1:team-match-draft:v4',
      JSON.stringify({
        savedAt: Date.now(),
        value: {
          title: '오늘 밤 급구 팀매치',
          venue: '한강 풋살장',
          date: todayDate,
          startTime: '',
          endTime: '',
        },
      }),
    );

    render(<TeamMatchCreatePageClient step="confirm" />);
    // usePersistedDraft의 useEffect(마운트 시 1회)가 커밋 이후 마이크로태스크로 플러시된다.
    // 이 파일의 다른 테스트들은 waitFor로 이를 기다리지만, waitFor의 내부 폴링은 실제
    // setTimeout에 의존해 fake timer 아래서는 영원히 끝나지 않는다 — act(async)로 직접 플러시한다.
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByLabelText('제목')).toHaveValue('오늘 밤 급구 팀매치');
    expect(screen.getByLabelText('날짜')).toHaveValue(todayDate);
  });

  // 2026-08-27 16:00Z = KST 8/28 01:00 — UTC 달력으론 아직 8/27 이라 시간대를 섞으면 갈리는 자리.
  it.each([
    ['KST 오늘(8/28)은 유지한다', '2026-08-28', '2026-08-28'],
    ['KST 로 이미 지난 어제(8/27)는 기본 날짜(+7일)로 되돌린다', '2026-08-27', '2026-09-04'],
  ])('KST 자정 직후: %s', async (_name, saved, expected) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-27T16:00:00.000Z'));
    window.localStorage.setItem(
      'teameet:v1:team-match-draft:v4',
      JSON.stringify({ savedAt: Date.now(), value: { title: '자정 경계', date: saved, startTime: '', endTime: '' } }),
    );

    render(<TeamMatchCreatePageClient step="confirm" />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByLabelText('날짜')).toHaveValue(expected);
  });
});

// Regression: 팀매치 취소는 되돌리는 API가 없는 파괴적 동작이다 — 신청자 전원이 강제 취소되고
// 알림이 발송된다. '변경사항 저장' 바로 아래 붙은 전폭 버튼이라 오탭 가능성이 높은데도
// 확인 절차 없이 한 번의 탭으로 즉시 실행되던 결함(finding #33)의 회귀 테스트.
describe('TeamMatchEditPageClient — cancel confirmation', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('팀매치 취소 버튼을 눌러도 확인 전에는 취소 API를 호출하지 않는다', async () => {
    confirmMock.mockResolvedValue(null); // 사용자가 확인 모달에서 '닫기'를 누른 경우
    render(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '팀매치 취소' }));

    await waitFor(() => expect(confirmMock).toHaveBeenCalled());
    expect(cancelTeamMatchMutate).not.toHaveBeenCalled();
  });

  // L29 — 닫기 버튼이 확정 버튼과 같은 '취소'였고, 제출한 참석명단이 잠긴다는 말이 없었다.
  it('확인창은 닫기 버튼을 "닫기"로 부르고 참석명단이 잠긴다고 알린다', async () => {
    confirmMock.mockResolvedValue(null);
    render(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '팀매치 취소' }));

    await waitFor(() => expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({
      confirmLabel: '팀매치 취소',
      cancelLabel: '닫기',
      tone: 'danger',
      message: expect.stringContaining('제출한 참석명단은 잠겨서 더는 수정할 수 없어요'),
      reason: expect.objectContaining({ label: '취소 사유 (선택)', required: false, maxLength: 500 }),
    })));
  });

  it('상대팀이 확정돼 수정이 잠긴 경기는 사유를 필수로 받는다', async () => {
    confirmMock.mockResolvedValue(null);
    teamMatchEditData.editable = false;
    try {
      render(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);
      fireEvent.click(await screen.findByRole('button', { name: '팀매치 취소' }));

      await waitFor(() => expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({
        reason: expect.objectContaining({ label: '취소 사유', required: true }),
      })));
    } finally {
      teamMatchEditData.editable = true;
    }
  });

  it('취소에 성공하면 404 가 되는 상세가 아니라 목록으로 바꿔 이동한다', async () => {
    confirmMock.mockResolvedValue('');
    cancelTeamMatchMutate.mockImplementationOnce((_body, options) => options.onSuccess());
    render(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '팀매치 취소' }));

    await waitFor(() => expect(routerReplace).toHaveBeenCalledWith('/team-matches'));
    expect(routerPush).not.toHaveBeenCalled();
  });

  it('확인 모달에서 적은 사유를 취소 API 로 보낸다', async () => {
    confirmMock.mockResolvedValue('개인 사정으로 어려워졌어요');
    render(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '팀매치 취소' }));

    await waitFor(() => {
      expect(cancelTeamMatchMutate).toHaveBeenCalledWith(
        { reason: '개인 사정으로 어려워졌어요' },
        expect.any(Object),
      );
    });
  });

  it('사유를 비워 두고 승인해도 취소는 진행되고 사유는 보내지 않는다', async () => {
    confirmMock.mockResolvedValue('');
    render(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '팀매치 취소' }));

    await waitFor(() => {
      expect(cancelTeamMatchMutate).toHaveBeenCalledWith({ reason: null }, expect.any(Object));
    });
  });
});

describe('TeamMatchEditPageClient — 비용은 건드리지 않으면 저장된 그대로', () => {
  const form = teamMatchEditData.form as typeof teamMatchEditData.form & { costNote?: string | null };
  afterEach(() => {
    cleanup();
    delete form.costNote;
  });
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it.each([
    ['비용 미정', null],
    ['무료초청', '무료초청'],
    ['금액', '총 90,000원 · 상대팀 30,000원'],
    ['상대팀 금액만', '상대팀 30,000원'],
    ['숫자 없는 글', '현장 정산'],
    ['숫자 섞인 글', '구장비 N분의 1'],
  ])('제목만 고쳐 저장해도 %s 그대로 보낸다', async (_label, costNote) => {
    form.costNote = costNote;
    render(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);

    fireEvent.change(await screen.findByDisplayValue('수정 중인 팀매치'), { target: { value: '제목만 수정' } });
    fireEvent.click(screen.getByRole('button', { name: '팀매치 만들기' }));

    await waitFor(() => expect(updateTeamMatchMutate).toHaveBeenCalled());
    expect(updateTeamMatchMutate.mock.calls[0][0]).toMatchObject({ title: '제목만 수정', costNote });
  });
});

describe('옛 임시 초안의 비용 이전', () => {
  const form = teamMatchEditData.form as typeof teamMatchEditData.form & { costNote?: string | null };
  afterEach(() => {
    cleanup();
    delete form.costNote;
  });
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it.each([
    [0, 0, null, null],
    [50000, 0, 50000, 0],
  ])('생성 초안 %s/%s → %s/%s 로 옮기고 옛 키를 지운다', async (cost, opponentCost, nextCost, nextOpponent) => {
    writeExpiringDraft('teameet:v1:team-match-draft:v3', { ...getTeamMatchCreateViewModel('info').draft, title: '작성 중', cost, opponentCost });
    render(<TeamMatchCreatePageClient step="info" />);

    expect(await screen.findByDisplayValue('작성 중')).toBeInTheDocument();
    expect(readExpiringDraft('teameet:v1:team-match-draft:v4')).toMatchObject({ title: '작성 중', cost: nextCost, opponentCost: nextOpponent });
    expect(localStorage.getItem('teameet:v1:team-match-draft:v3')).toBeNull();
  });

  it('수정 초안은 입력한 내용을 살리고 비용만 저장된 매치의 값으로 되돌린다', async () => {
    form.costNote = null;
    const oldKey = 'teameet:v1:team-match-edit-draft:v1:team-match-edit-1';
    writeExpiringDraft(oldKey, {
      teamMatchId: 'team-match-edit-1', version: 'v1', competitionConfigVersionId: null,
      regionId: 'region-gangnam', rulesChanged: false, touched: true,
      draft: { ...draftFromTeamMatchEdit({ ...teamMatchEditData, status: 'recruiting' as const }), title: '고치던 제목', cost: 0, opponentCost: 0 },
    });
    render(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '팀매치 만들기' }));

    await waitFor(() => expect(updateTeamMatchMutate).toHaveBeenCalled());
    expect(updateTeamMatchMutate.mock.calls[0][0]).toMatchObject({ title: '고치던 제목', costNote: null });
    expect(localStorage.getItem(oldKey)).toBeNull();
  });
});
