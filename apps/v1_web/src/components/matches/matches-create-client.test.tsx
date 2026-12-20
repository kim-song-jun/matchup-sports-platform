import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { trackEvent } from '@/lib/analytics';
import { readExpiringDraft, writeExpiringDraft } from '@/lib/expiring-draft';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { v1PlaceSearchFixture } from '@/test/msw/fixtures';
import type { V1MatchEdit } from '@/types/api';
import type { MatchCreateViewModel } from './matches.types';
import { draftFromMatchEdit, MatchCreatePageClient, MatchEditPageClient } from './matches-create-client';

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

// 기존 단위 테스트의 얇은 view/hook을 유지하고, 시간 회귀만 실제 화면·API consumer로 검증한다.
const realTimeConsumer = vi.hoisted(() => ({ enabled: false }));

const { createMatchMutate, routerPush, uploadImagesMutateAsync, confirmMock, updateMatchMutate, cancelMatchMutate, closeMatchMutate, reopenMatchMutate, matchEditData, matchEditQueryState, matchEditRefetch } = vi.hoisted(() => {
  // useEffect(..., [editQuery.data])가 참조로 비교하므로, 매 렌더마다 새 객체를 돌려주면
  // 훅이 재실행 → setDraft → 리렌더 → 훅 재실행의 무한 루프에 빠진다. 안정적인 참조 하나를
  // 모듈 스코프에 고정해 실제 React Query의 캐시된 참조 안정성을 흉내낸다.
  const matchEditData: V1MatchEdit = {
    matchId: 'match-edit-1',
    editable: true,
    lockedReason: null,
    form: {
      sportId: 'sport-futsal',
      regionId: 'region-gangnam',
      title: '수정 중인 매치',
      imageUrl: null,
      startsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      // 마감 시각은 '모집 마감/다시 열기' 토글이 읽는 값이라 fixture 에 자리를 만들어 둔다
      // (테스트마다 과거/미래로 바꿔 넣는다).
      deadlineAt: null,
      capacity: 10,
      manualPlaceName: '한강 풋살장',
    },
    status: 'recruiting',
    participantCount: 1,
    version: 'v1',
  };
  return {
    createMatchMutate: vi.fn(),
    routerPush: vi.fn(),
    uploadImagesMutateAsync: vi.fn(),
    confirmMock: vi.fn(),
    updateMatchMutate: vi.fn(),
    cancelMatchMutate: vi.fn(),
    closeMatchMutate: vi.fn(),
    reopenMatchMutate: vi.fn(),
    // 로드 실패(권한 없음 등) 케이스를 개별 테스트에서 켰다 끄는 스위치. 객체 프로퍼티만
    // 바꾸면 되므로(재대입 아님) 아래 vi.mock 팩토리가 참조하는 값도 그대로 갱신된다.
    matchEditQueryState: { isError: false },
    matchEditRefetch: vi.fn(),
    matchEditData,
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/components/v1-ui/confirm-modal', async () => ({
  ...(await vi.importActual<typeof import('@/components/v1-ui/confirm-modal')>('@/components/v1-ui/confirm-modal')),
  useConfirm: () => ({ confirm: confirmMock, ConfirmModal: null }),
}));

vi.mock('@/hooks/use-v1-api', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/use-v1-api')>('@/hooks/use-v1-api');
  return {
    useV1MasterSports: (...args: Parameters<typeof actual.useV1MasterSports>) => realTimeConsumer.enabled ? actual.useV1MasterSports(...args) : ({
      data: [{ id: 'sport-futsal', code: 'futsal', name: '풋살', levels: [] }],
    }),
    useV1MasterRegions: () => realTimeConsumer.enabled ? actual.useV1MasterRegions() : ({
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
    useV1CreateMatch: () => realTimeConsumer.enabled ? actual.useV1CreateMatch() : ({ mutate: createMatchMutate, isPending: false }),
    useV1UploadImages: () => realTimeConsumer.enabled ? actual.useV1UploadImages() : ({ mutateAsync: uploadImagesMutateAsync, isPending: false }),
    useV1PlaceSearch: actual.useV1PlaceSearch,
    useV1PublicKakaoMapsKey: actual.useV1PublicKakaoMapsKey,
    useV1MyRecentVenues: () => realTimeConsumer.enabled ? actual.useV1MyRecentVenues() : ({ data: undefined }),
    useV1MatchEdit: (matchId: string) => realTimeConsumer.enabled ? actual.useV1MatchEdit(matchId) : ({
      data: matchEditQueryState.isError ? undefined : matchEditData,
      isError: matchEditQueryState.isError,
      isLoading: false,
      refetch: matchEditRefetch,
    }),
    useV1UpdateMatch: (matchId: string) => realTimeConsumer.enabled ? actual.useV1UpdateMatch(matchId) : ({ mutate: updateMatchMutate, isPending: false }),
    useV1CancelMatch: (matchId: string) => realTimeConsumer.enabled ? actual.useV1CancelMatch(matchId) : ({ mutate: cancelMatchMutate, isPending: false }),
    useV1CloseMatch: (matchId: string) => realTimeConsumer.enabled ? actual.useV1CloseMatch(matchId) : ({ mutate: closeMatchMutate, isPending: false }),
    useV1ReopenMatch: (matchId: string) => realTimeConsumer.enabled ? actual.useV1ReopenMatch(matchId) : ({ mutate: reopenMatchMutate, isPending: false }),
  };
});

vi.mock('./matches-page', async () => {
  const actual = await vi.importActual<typeof import('./matches-page')>('./matches-page');
  return {
    MatchCreatePageView: ({ model }: { model: MatchCreateViewModel }) => {
      if (realTimeConsumer.enabled) return <actual.MatchCreatePageView model={model} />;
      const form = model.form;
      if (!form) return null;
      return (
        <div>
          <span data-testid="match-step">{model.step}</span>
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
              if (file && form.uploadImage) form.onFieldChange('image', await form.uploadImage(file));
            }}
          />
          <button type="button" onClick={form.onSubmit}>
            매치 만들기
          </button>
          <button type="button" onClick={form.onNext}>
            다음
          </button>
          <button type="button" onClick={form.onBack}>
            이전
          </button>
          {form.onCancel ? (
            <button type="button" onClick={form.onCancel}>
              매치 취소
            </button>
          ) : null}
          {form.recruitingToggle ? (
            <button type="button" onClick={form.recruitingToggle.onClick}>
              {form.recruitingToggle.label}
            </button>
          ) : null}
        </div>
      );
    },
  };
});

describe('MatchCreatePageClient — GA events', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    createMatchMutate.mockImplementation((_payload, { onSuccess }) => {
      onSuccess({ matchId: 'match-new', detailRoute: '/matches/match-new' });
    });
    uploadImagesMutateAsync.mockResolvedValue({ urls: ['/uploads/match-cover.webp'] });
  });

  it('fires match_create_complete with the selected sportType after a successful create', async () => {
    render(<MatchCreatePageClient step="confirm" />);

    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + 7);
    const dateInput = futureDate.toISOString().slice(0, 10);

    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '주말 풋살 매치' } });
    fireEvent.change(screen.getByLabelText('장소'), { target: { value: '한강 풋살장' } });
    fireEvent.change(screen.getByLabelText('날짜'), { target: { value: dateInput } });
    fireEvent.change(screen.getByLabelText('시작 시간'), { target: { value: '18:00' } });

    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));

    await waitFor(() => {
      expect(createMatchMutate).toHaveBeenCalled();
    });
    expect(createMatchMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        sportId: 'sport-futsal',
        regionId: 'region-gangnam',
        title: '주말 풋살 매치',
        manualPlaceName: '한강 풋살장',
        imageUrl: null,
      }),
      expect.any(Object),
    );
    expect(trackEvent).toHaveBeenCalledWith('match_create_complete', { sportType: '풋살' });
  });

  it('submits the uploaded image URL instead of a fixed mock image', async () => {
    render(<MatchCreatePageClient step="confirm" />);
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + 7);

    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '이미지 매치' } });
    fireEvent.change(screen.getByLabelText('장소'), { target: { value: '체육관' } });
    fireEvent.change(screen.getByLabelText('날짜'), { target: { value: futureDate.toISOString().slice(0, 10) } });
    fireEvent.change(screen.getByLabelText('시작 시간'), { target: { value: '18:00' } });
    fireEvent.change(screen.getByLabelText('대표 이미지'), {
      target: { files: [new File(['image'], 'cover.webp', { type: 'image/webp' })] },
    });

    await waitFor(() => expect(uploadImagesMutateAsync).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));

    await waitFor(() => {
      expect(createMatchMutate).toHaveBeenCalledWith(
        expect.objectContaining({ imageUrl: '/uploads/match-cover.webp' }),
        expect.any(Object),
      );
    });
  });

  it('keeps legitimate date and time values that happen to match old sample defaults', async () => {
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + 7);
    const date = futureDate.toISOString().slice(0, 10);
    // 드래프트는 저장 시각이 담긴 봉투 형태로 보관된다(만료 판정용) — 평면 JSON을 직접
    // 넣으면 "언제 저장됐는지 모르는 예전 형식"으로 간주돼 폐기된다(lib/expiring-draft.ts).
    // 이 테스트가 검증하려는 건 저장 형식이 아니라 "옛 샘플 기본값과 우연히 같은 정상 입력이
    // 지워지지 않는다"이므로, 지금 막 저장된 드래프트로 픽스처를 만든다.
    writeExpiringDraft('teameet:v1:match-draft', {
      title: '사용자가 직접 작성한 매치',
      venue: '사용자가 선택한 체육관',
      date,
      startTime: '18:00',
      endTime: '20:00',
    });

    render(<MatchCreatePageClient step="confirm" />);

    await waitFor(() => expect(screen.getByLabelText('날짜')).toHaveValue(date));
    expect(screen.getByLabelText('시작 시간')).toHaveValue('18:00');
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));

    await waitFor(() => {
      expect(createMatchMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '사용자가 직접 작성한 매치',
          manualPlaceName: '사용자가 선택한 체육관',
        }),
        expect.any(Object),
      );
    });
  });
});

describe('개인 매치 종료 시간 — 실제 화면과 API 제출 계약', () => {
  const apiBase = 'http://localhost/api/v1';
  const postBodies: unknown[] = [];
  const patchBodies: unknown[] = [];
  let editEndAt: string | null | undefined;
  let editStartAt: string;
  const server = setupServer(
    http.get(`${apiBase}/master/sports`, () => HttpResponse.json({ data: [{ id: 'sport-futsal', code: 'futsal', name: '풋살', levels: [] }] })),
    http.get(`${apiBase}/master/regions`, () => HttpResponse.json({ data: [
      { id: 'region-seoul', code: 'seoul', name: '서울', parentId: null, level: 1, children: [
        { id: 'region-gangnam', code: 'gangnam', name: '강남구', parentId: 'region-seoul', level: 2 },
      ] },
    ] })),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
    http.get(`${apiBase}/matches/me/recent-venues`, () => HttpResponse.json({ data: { items: [] } })),
    http.get(`${apiBase}/public/integrations/kakao-maps-key`, () => HttpResponse.json({ data: { kakaoMapsJsKey: null } })),
    http.get(`${apiBase}/places/search`, () => HttpResponse.json({ data: { items: v1PlaceSearchFixture.items, hasMore: false } })),
    http.post(`${apiBase}/matches`, async ({ request }) => {
      postBodies.push(await request.json());
      return HttpResponse.json({ data: { matchId: 'match-created', detailRoute: '/matches/match-created' } });
    }),
    http.get(`${apiBase}/matches/match-edit-1/edit`, () => HttpResponse.json({ data: {
      ...matchEditData, form: { ...matchEditData.form, startsAt: editStartAt, endsAt: editEndAt },
    } })),
    http.patch(`${apiBase}/matches/match-edit-1`, async ({ request }) => {
      patchBodies.push(await request.json());
      return HttpResponse.json({ data: { matchId: 'match-edit-1', detailRoute: '/matches/match-edit-1' } });
    }),
  );
  let queryClient: QueryClient;
  const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');

  beforeAll(() => {
    server.listen({ onUnhandledRequest: 'error' });
    // jsdom에는 스크롤 API가 없지만 오류 필드 focus는 실제 DOM에서 검증한다.
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  });
  afterAll(() => {
    server.close();
    if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  });
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    vi.stubEnv('NEXT_PUBLIC_API_URL', apiBase);
    realTimeConsumer.enabled = true;
    postBodies.length = 0;
    patchBodies.length = 0;
    editStartAt = matchEditData.form.startsAt;
    editEndAt = undefined;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  });
  afterEach(() => {
    cleanup();
    queryClient.clear();
    realTimeConsumer.enabled = false;
    server.resetHandlers();
    vi.unstubAllEnvs();
    __resetOverlayHistoryForTests();
    __resetNavigationHistoryForTests();
  });

  function seedDraft(endTime: string) {
    const future = new Date();
    future.setDate(future.getDate() + 7);
    const date = future.toISOString().slice(0, 10);
    writeExpiringDraft('teameet:v1:match-draft', {
      title: '시간 검증 매치', place: { kind: 'manual', name: '한강 풋살장' }, date, startTime: '10:00', endTime,
    });
    writeExpiringDraft('teameet:v1:match-selection', { sportId: 'sport-futsal', regionId: 'region-gangnam' });
    return date;
  }

  function renderStep(step: 'place-time' | 'confirm') {
    return render(<QueryClientProvider client={queryClient}><MatchCreatePageClient step={step} /></QueryClientProvider>);
  }

  it('500×757 내부 스크롤러에서 필수 시작 시간 입력과 오류를 고정 CTA 위에 함께 드러낸다', async () => {
    seedDraft('');
    render(<main className="tm-scroll-area" style={{ overflowY: 'auto' }}>
      <QueryClientProvider client={queryClient}><MatchCreatePageClient step="place-time" /></QueryClientProvider>
    </main>);
    await waitFor(() => expect(screen.getByLabelText('지역')).toHaveValue('region-gangnam'));
    const input = screen.getByLabelText('시작 시간');
    const field = input.closest('.tm-create-field');
    const scroller = screen.getByRole('main');
    const footer = scroller.querySelector('.tm-create-fixed-cta');
    if (!(field instanceof HTMLElement) || !(footer instanceof HTMLElement)) throw new Error('실제 필드/CTA가 필요해요');
    // jsdom에는 레이아웃/네이티브 smooth 스크롤이 없다. 제보의 정착한 좌표를 geometry seam에
    // 넣고 실제 다음→검증→포커스 consumer가 스크롤 소유자의 값을 바꿔 가림을 해소하는지 검증한다.
    // 실제 브라우저의 smooth 중단 원인이나 viewport별 시각 PASS를 대신하는 테스트가 아니다.
    footer.style.position = 'fixed';
    Object.defineProperties(scroller, {
      clientHeight: { configurable: true, value: 701 },
      scrollHeight: { configurable: true, value: 1062 },
      scrollTo: { configurable: true, value: (options: ScrollToOptions) => {
        scroller.scrollTop = Math.max(0, Math.min(options.top ?? 0, 361));
      } },
    });
    vi.spyOn(scroller, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 56, 500, 701));
    vi.spyOn(footer, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 668, 500, 89));
    vi.spyOn(field, 'getBoundingClientRect').mockImplementation(() => new DOMRect(20, 620 - scroller.scrollTop, 218, 110));
    vi.spyOn(input, 'getBoundingClientRect').mockImplementation(() => new DOMRect(36, 668 - scroller.scrollTop, 186, 24));
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));

    const message = screen.getByText('시작 시간을 입력해 주세요');
    expect(input).toHaveFocus();
    expect(input).toHaveAccessibleDescription(message.textContent ?? '');
    expect(field.getBoundingClientRect().top).toBeGreaterThanOrEqual(scroller.getBoundingClientRect().top);
    expect(field.getBoundingClientRect().bottom).toBeLessThan(footer.getBoundingClientRect().top);
    expect(routerPush).not.toHaveBeenCalled();
    expect(postBodies).toEqual([]);
    fireEvent.change(input, { target: { value: '10:00' } });
    fireEvent.change(screen.getByLabelText('종료 시간'), { target: { value: '11:00' } });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(routerPush).toHaveBeenCalledWith('/matches/new/confirm');
    expect(postBodies).toEqual([]);
  });

  it('지역 칸도 다른 필수 칸과 같은 구조다 — 칸이 블록이라 위 여백을 받고, 별표는 라벨 밖에서 같은 간격으로 붙는다', async () => {
    seedDraft('');
    renderStep('place-time');
    await waitFor(() => expect(screen.getByLabelText('지역')).toHaveValue('region-gangnam'));

    const rowOf = (name: string) => {
      const label = screen.getByText(name, { selector: 'label' });
      const field = label.closest('.tm-create-field');
      const row = label.parentElement;
      if (!(field instanceof HTMLElement) || !(row instanceof HTMLElement)) throw new Error(`${name} 칸 구조를 찾지 못했어요`);
      return { label, field, row };
    };
    const region = rowOf('지역');
    const date = rowOf('날짜');

    // <label> 로 감싸면 인라인이라 .tm-create-field 의 위 여백이 먹히지 않아 위 안내 줄에 4px 로 붙는다.
    expect(region.field.tagName).toBe(date.field.tagName);
    expect(region.field.tagName).toBe('DIV');
    // 별표가 라벨 안에 있으면 라벨과 2px 만 떨어진다 — 다른 칸은 라벨 밖 flex 줄에서 gap 으로 띄운다.
    const asterisk = region.row.querySelector('[aria-hidden="true"]');
    expect(asterisk).toHaveTextContent('*');
    expect(region.label.contains(asterisk)).toBe(false);
    expect(region.row.getAttribute('style')).toBe(date.row.getAttribute('style'));
  });

  it('자정을 넘는 경기의 종료 날짜 직접 선택 안내를 표시하고 날짜를 자동 변경하지 않는다', async () => {
    seedDraft('');
    renderStep('place-time');
    await waitFor(() => expect(screen.getByLabelText('지역')).toHaveValue('region-gangnam'));
    fireEvent.change(screen.getByLabelText('시작 시간'), { target: { value: '23:00' } });
    fireEvent.change(screen.getByLabelText('종료 시간'), { target: { value: '01:00' } });

    const guidance = '비워두면 시작 날짜와 같아요. 자정을 넘는 경기는 다음 날을 선택해 주세요.';
    expect(screen.getByText(guidance)).toBeVisible();
    expect(screen.getByLabelText('종료 날짜')).toHaveAccessibleDescription(guidance);
    expect(screen.getByLabelText('종료 날짜')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: '다음' }));

    expect(screen.getByText('종료 시간은 시작 시간보다 늦어야 해요')).toBeVisible();
    expect(screen.getByLabelText('종료 날짜')).toHaveValue('');
    expect(routerPush).not.toHaveBeenCalled();
    expect(postBodies).toEqual([]);
  });

  it.each(['09:00', '10:00'])('10:00→%s 입력은 다음을 막고 종료 오류·값·포커스를 유지하며 정정 후 진행한다', async (endTime) => {
    const date = seedDraft('');
    const view = renderStep('place-time');
    await waitFor(() => expect(screen.getByLabelText('지역')).toHaveValue('region-gangnam'));
    fireEvent.change(screen.getByLabelText('종료 시간'), { target: { value: endTime } });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));

    expect(screen.getByText('종료 시간은 시작 시간보다 늦어야 해요')).toBeVisible();
    expect(screen.getByLabelText('종료 시간')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('종료 시간')).toHaveAccessibleDescription('종료 시간은 시작 시간보다 늦어야 해요');
    expect(screen.getByLabelText('종료 시간')).toHaveFocus();
    expect(screen.getByLabelText('날짜')).toHaveValue(date);
    expect(screen.getByLabelText('시작 시간')).toHaveValue('10:00');
    expect(screen.getByLabelText('종료 시간')).toHaveValue(endTime);
    expect(routerPush).not.toHaveBeenCalled();
    expect(postBodies).toEqual([]);

    fireEvent.change(screen.getByLabelText('종료 시간'), { target: { value: '11:00' } });
    expect(screen.queryByText('종료 시간은 시작 시간보다 늦어야 해요')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(routerPush).toHaveBeenCalledWith('/matches/new/confirm');
    view.unmount();
    renderStep('confirm');
    expect(await screen.findByText(`${date} 10:00-11:00`)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '이전' }));
    expect(routerPush).toHaveBeenLastCalledWith('/matches/new/place-time');
    expect(readExpiringDraft('teameet:v1:match-draft')).toMatchObject({ date, startTime: '10:00', endTime: '11:00', place: { kind: 'manual', name: '한강 풋살장' } });
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));
    await waitFor(() => expect(postBodies).toHaveLength(1));
    expect(postBodies[0]).toMatchObject({ startsAt: new Date(`${date}T10:00:00`).toISOString(), endsAt: new Date(`${date}T11:00:00`).toISOString() });
    await waitFor(() => expect(routerPush).toHaveBeenLastCalledWith('/matches/match-created'));
  });

  it.each(['09:00', '10:00', '24:00'])('잘못된 %s 종료 초안으로 확인에 직접 진입해도 오류와 수정 링크를 표시하고 POST하지 않는다', async (endTime) => {
    const date = seedDraft(endTime);
    renderStep('confirm');
    await screen.findByText('서울 강남구');
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));
    await screen.findByRole('button', { name: '매치 만들기' });

    expect(postBodies).toEqual([]);
    const correction = screen.getByRole('link', { name: /종료 시간은 시작 시간보다 늦어야 해요/ });
    expect(correction).toHaveAttribute('href', '/matches/new/place-time');
    expect(screen.getByText(`${date} 10:00-${endTime}`)).toBeVisible();
    expect(routerPush).not.toHaveBeenCalled();
    expect(readExpiringDraft('teameet:v1:match-draft')).toMatchObject({ date, startTime: '10:00', endTime });
  });

  it.each(['11:00', ''])('정상 종료 %s와 종료 생략은 다음·확인·실제 POST에서 값을 유지한다', async (endTime) => {
    const date = seedDraft(endTime);
    const view = renderStep('place-time');
    await waitFor(() => expect(screen.getByLabelText('지역')).toHaveValue('region-gangnam'));
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(routerPush).toHaveBeenCalledWith('/matches/new/confirm');
    view.unmount();
    renderStep('confirm');
    await screen.findByText('서울 강남구');
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));

    await waitFor(() => expect(postBodies).toHaveLength(1));
    expect(postBodies[0]).toMatchObject({
      title: '시간 검증 매치', manualPlaceName: '한강 풋살장',
      startsAt: new Date(`${date}T10:00:00`).toISOString(),
      endsAt: endTime ? new Date(`${date}T${endTime}:00`).toISOString() : null,
    });
    await waitFor(() => expect(routerPush).toHaveBeenLastCalledWith('/matches/match-created'));
  });

  it.each([undefined, null])('종료가 %s인 수정 데이터는 종료 입력을 비워 두고 실제 저장 payload에도 생략을 보존한다', async (endsAt) => {
    editEndAt = endsAt;
    render(<QueryClientProvider client={queryClient}><MatchEditPageClient matchId="match-edit-1" /></QueryClientProvider>);
    await screen.findByRole('button', { name: '다음' });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    await waitFor(() => expect(screen.getByLabelText('제목')).toHaveValue('수정 중인 매치'));
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getByLabelText('종료 시간')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    fireEvent.click(screen.getByRole('button', { name: '변경사항 저장' }));

    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0]).toMatchObject({ endsAt: null, title: '수정 중인 매치', manualPlaceName: '한강 풋살장' });
    expect(postBodies).toEqual([]);
    await waitFor(() => expect(routerPush).toHaveBeenLastCalledWith('/matches/match-edit-1'));
  });

  it.each([false, true])('API 유효 익일 종료 매치는 제목 변경 %s에서도 실제 수정 흐름과 PATCH 시각을 보존한다', async (changeTitle) => {
    const date = seedDraft('');
    const nextDay = new Date(`${date}T12:00:00`);
    nextDay.setDate(nextDay.getDate() + 1);
    const endDate = nextDay.toISOString().slice(0, 10);
    editStartAt = new Date(`${date}T23:00:00`).toISOString();
    editEndAt = new Date(`${endDate}T01:00:00`).toISOString();
    render(<QueryClientProvider client={queryClient}><MatchEditPageClient matchId="match-edit-1" /></QueryClientProvider>);
    await screen.findByRole('button', { name: '다음' });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    await waitFor(() => expect(screen.getByLabelText('제목')).toHaveValue('수정 중인 매치'));
    if (changeTitle) fireEvent.change(screen.getByLabelText('제목'), { target: { value: '밤 매치 제목 정정' } });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getByLabelText('시작 시간')).toHaveValue('23:00');
    expect(screen.getByLabelText('종료 시간')).toHaveValue('01:00');
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getByRole('button', { name: '변경사항 저장' })).toBeVisible();
    expect(screen.getByText(`${date} 23:00-${endDate} 01:00`)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '이전' }));
    expect(screen.getByLabelText('종료 날짜')).toHaveValue(endDate);
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getByRole('button', { name: '변경사항 저장' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '변경사항 저장' }));

    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0]).toMatchObject({ startsAt: editStartAt, endsAt: editEndAt, title: changeTitle ? '밤 매치 제목 정정' : '수정 중인 매치' });
    expect(patchBodies[0]).not.toHaveProperty('endDate');
    expect(patchBodies[0]).not.toHaveProperty('endTime');
    expect(postBodies).toEqual([]);
    await waitFor(() => expect(routerPush).toHaveBeenLastCalledWith('/matches/match-edit-1'));
  });

  it('사용자가 종료 날짜를 명시적으로 고르면 익일 종료를 확인 화면과 생성 POST에서 보존한다', async () => {
    const date = seedDraft('09:00');
    const nextDay = new Date(`${date}T12:00:00`);
    nextDay.setDate(nextDay.getDate() + 1);
    const endDate = nextDay.toISOString().slice(0, 10);
    const view = renderStep('place-time');
    await waitFor(() => expect(screen.getByLabelText('지역')).toHaveValue('region-gangnam'));
    expect(screen.getByLabelText('종료 날짜')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('종료 날짜'), { target: { value: endDate } });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(routerPush).toHaveBeenCalledWith('/matches/new/confirm');
    view.unmount();
    renderStep('confirm');
    expect(await screen.findByText(`${date} 10:00-${endDate} 09:00`)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));

    await waitFor(() => expect(postBodies).toHaveLength(1));
    expect(postBodies[0]).toMatchObject({ startsAt: new Date(`${date}T10:00:00`).toISOString(), endsAt: new Date(`${endDate}T09:00:00`).toISOString() });
    expect(postBodies[0]).not.toHaveProperty('endDate');
    expect(postBodies[0]).not.toHaveProperty('endTime');
    await waitFor(() => expect(routerPush).toHaveBeenLastCalledWith('/matches/match-created'));
  });

  it.each(['not-a-date', '2099-02-30'])('손상된 종료 날짜 %s를 복원한 확인 화면은 날짜 오류와 수정 링크를 표시하고 POST하지 않는다', async (endDate) => {
    const date = seedDraft('11:00');
    writeExpiringDraft('teameet:v1:match-draft', { title: '시간 검증 매치', place: { kind: 'manual', name: '한강 풋살장' }, date, startTime: '10:00', endTime: '11:00', endDate });
    renderStep('confirm');
    await screen.findByText('서울 강남구');
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));
    await screen.findByRole('button', { name: '매치 만들기' });

    expect(postBodies).toEqual([]);
    expect(screen.getByRole('link', { name: /종료 날짜를 확인해 주세요/ })).toHaveAttribute('href', '/matches/new/place-time');
    expect(routerPush).not.toHaveBeenCalled();
    expect(readExpiringDraft('teameet:v1:match-draft')).toMatchObject({ endDate, endTime: '11:00' });
  });

  it('검색 결과를 고르면 좌표·provider 가 생성 payload 에 실린다', async () => {
    const date = seedDraft('11:00');
    writeExpiringDraft('teameet:v1:match-draft', { title: '시간 검증 매치', date, startTime: '10:00', endTime: '11:00' });
    const view = renderStep('place-time');
    fireEvent.change(await screen.findByRole('combobox', { name: '장소' }), { target: { value: '망원' } });
    // 검색어 하이라이트(<mark>)가 이름을 쪼개므로 접근성 이름 대신 텍스트로 찾는다.
    const option = await waitFor(() => {
      const found = screen.getAllByRole('option').find((item) => item.textContent?.includes('망원한강공원 풋살장'));
      if (!found) throw new Error('option not found');
      return found;
    });
    fireEvent.click(option);
    view.unmount();
    renderStep('confirm');
    expect(await screen.findByText('서울 마포구 마포나루길 467')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));

    await waitFor(() => expect(postBodies).toHaveLength(1));
    expect(postBodies[0]).toMatchObject({
      manualPlaceName: '망원한강공원 풋살장',
      addressText: '서울 마포구 마포나루길 467',
      placeLatitude: 37.5558,
      placeLongitude: 126.8985,
      placeProvider: 'kakao',
      placeProviderId: 'kakao-place-mangwon-hangang',
    });
  });

  it('직접 입력한 장소는 이름만 보내고 좌표 필드는 보내지 않는다', async () => {
    seedDraft('11:00');
    renderStep('confirm');
    await screen.findByText('서울 강남구');
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));

    await waitFor(() => expect(postBodies).toHaveLength(1));
    expect(postBodies[0]).toMatchObject({ manualPlaceName: '한강 풋살장' });
    for (const key of ['placeLatitude', 'placeLongitude', 'placeProvider', 'placeProviderId']) {
      expect(postBodies[0]).not.toHaveProperty(key);
    }
  });

  it('좌표 없는 옛 매치를 수정하면 장소가 직접 입력값으로 보인다', async () => {
    render(<QueryClientProvider client={queryClient}><MatchEditPageClient matchId="match-edit-1" /></QueryClientProvider>);
    await screen.findByRole('button', { name: '다음' });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    await waitFor(() => expect(screen.getByLabelText('제목')).toHaveValue('수정 중인 매치'));
    fireEvent.click(screen.getByRole('button', { name: '다음' }));

    expect(screen.getByRole('textbox', { name: '장소' })).toHaveValue('한강 풋살장');
  });

  describe('휴대폰 인증·활동 정보 게이트', () => {
    const gates = [
      { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요' },
      { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요' },
    ];
    const gateBody = (code: string, message: string, details: unknown) => HttpResponse.json({ status: 'error', statusCode: 403, code, message, details }, { status: 403 });
    const serverError = () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.' }, { status: 500 });
    const withGateModals = (element: ReactElement) => render(
      <QueryClientProvider client={queryClient}>
        {element}
        <ActivityProfileRequiredModal />
        <PhoneVerificationRequiredModal />
      </QueryClientProvider>,
    );
    const EDIT = `${apiBase}/matches/match-edit-1`;

    // 안내 창이 열린 동안 뒤 화면은 접근성 트리에서 빠지므로 hidden 까지 포함해 찾는다.
    const control = (name: string) => screen.getByRole('button', { name, hidden: true });

    async function openEditConfirmStep() {
      withGateModals(<MatchEditPageClient matchId="match-edit-1" />);
      await screen.findByRole('button', { name: '다음' });
      fireEvent.click(screen.getByRole('button', { name: '다음' }));
      await waitFor(() => expect(screen.getByLabelText('제목')).toHaveValue('수정 중인 매치'));
      fireEvent.click(screen.getByRole('button', { name: '다음' }));
      fireEvent.click(screen.getByRole('button', { name: '다음' }));
    }

    const editActions = [
      { name: '변경사항 저장', method: 'patch' as const, url: EDIT, fallback: '매치를 수정하지 못했어요. 다시 시도해 주세요.', closed: false },
      { name: '매치 취소', method: 'post' as const, url: `${EDIT}/cancel`, fallback: '매치를 취소하지 못했어요. 다시 시도해 주세요.', closed: false },
      { name: '모집 마감', method: 'post' as const, url: `${EDIT}/close`, fallback: '모집을 마감하지 못했어요. 다시 시도해 주세요.', closed: false },
      { name: '모집 다시 열기', method: 'post' as const, url: `${EDIT}/reopen`, fallback: '모집을 다시 열지 못했어요. 다시 시도해 주세요.', closed: true },
    ];

    function prepareEdit(closed: boolean) {
      confirmMock.mockResolvedValue(true);
      if (closed) {
        server.use(http.get(`${EDIT}/edit`, () => HttpResponse.json({ data: {
          ...matchEditData, status: 'closed', form: { ...matchEditData.form, startsAt: editStartAt, endsAt: editEndAt },
        } })));
      }
    }

    it.each(gates)('만들기가 $code 에 막히면 안내 창만 뜨고 「저장할 수 없어요」 카드는 그리지 않는다', async ({ code, message, details, modalTitle }) => {
      let attempts = 0;
      server.use(http.post(`${apiBase}/matches`, () => { attempts += 1; return gateBody(code, message, details); }));
      seedDraft('11:00');
      withGateModals(<MatchCreatePageClient step="confirm" />);
      await screen.findByText('서울 강남구');
      fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));

      expect(await screen.findByText(modalTitle)).toBeInTheDocument();
      await waitFor(() => expect(control('매치 만들기')).toBeEnabled());
      expect(attempts).toBe(1);
      expect(screen.queryByText(message)).not.toBeInTheDocument();
      expect(screen.queryByText('저장할 수 없어요')).not.toBeInTheDocument();
      expect(screen.queryByText('매치를 만들지 못했어요. 다시 시도해 주세요.')).not.toBeInTheDocument();
      expect(routerPush).not.toHaveBeenCalled();
    });

    it('만들기가 서버 500 으로 실패하면 안내 창 없이 서버 문구를 「저장할 수 없어요」 카드에 그린다', async () => {
      server.use(http.post(`${apiBase}/matches`, serverError));
      seedDraft('11:00');
      withGateModals(<MatchCreatePageClient step="confirm" />);
      await screen.findByText('서울 강남구');
      fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));

      expect(await screen.findByText('저장할 수 없어요')).toBeInTheDocument();
      expect(screen.getByText('서버에서 문제가 생겼어요.')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('만들기가 네트워크 실패하면 안내 창 없이 일반 실패 문구를 카드에 그린다', async () => {
      server.use(http.post(`${apiBase}/matches`, () => HttpResponse.error()));
      seedDraft('11:00');
      withGateModals(<MatchCreatePageClient step="confirm" />);
      await screen.findByText('서울 강남구');
      fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));

      expect(await screen.findByText('매치를 만들지 못했어요. 다시 시도해 주세요.')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    describe.each(editActions)('수정 화면 — $name', ({ name, method, url, fallback, closed }) => {
      it.each(gates)('$code 에 막히면 안내 창만 뜨고 「저장할 수 없어요」 카드는 그리지 않는다', async ({ code, message, details, modalTitle }) => {
        let attempts = 0;
        prepareEdit(closed);
        server.use(http[method](url, () => { attempts += 1; return gateBody(code, message, details); }));
        await openEditConfirmStep();
        fireEvent.click(screen.getByRole('button', { name }));

        expect(await screen.findByText(modalTitle)).toBeInTheDocument();
        await waitFor(() => expect(control(name)).toBeEnabled());
        expect(attempts).toBe(1);
        expect(screen.queryByText(message)).not.toBeInTheDocument();
        expect(screen.queryByText('저장할 수 없어요')).not.toBeInTheDocument();
        expect(screen.queryByText(fallback)).not.toBeInTheDocument();
        expect(routerPush).not.toHaveBeenCalled();
      });

      it('서버 500 은 안내 창 없이 서버 문구를 「저장할 수 없어요」 카드에 그린다', async () => {
        prepareEdit(closed);
        server.use(http[method](url, serverError));
        await openEditConfirmStep();
        fireEvent.click(screen.getByRole('button', { name }));

        expect(await screen.findByText('저장할 수 없어요')).toBeInTheDocument();
        expect(screen.getByText('서버에서 문제가 생겼어요.')).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });

      it('네트워크 실패는 안내 창 없이 일반 실패 문구를 카드에 그린다', async () => {
        prepareEdit(closed);
        server.use(http[method](url, () => HttpResponse.error()));
        await openEditConfirmStep();
        fireEvent.click(screen.getByRole('button', { name }));

        expect(await screen.findByText(fallback)).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });
  });
});

describe('match edit hydration', () => {
  it('좌표·provider 가 모두 있는 수정 응답은 지도 핀이 있는 장소로 복원된다', () => {
    const draft = draftFromMatchEdit({
      ...matchEditData,
      form: { ...matchEditData.form, addressText: '서울 마포구 마포나루길 467', placeLatitude: 37.5558, placeLongitude: 126.8985, placeProvider: 'kakao', placeProviderId: 'kakao-place-mangwon-hangang' },
    });
    expect(draft.place).toMatchObject({ kind: 'picked', latitude: 37.5558, providerPlaceId: 'kakao-place-mangwon-hangang' });
  });
  it.each([undefined, null])('종료 시각이 %s이면 시작 시각을 복사하지 않고 종료 생략을 유지한다', (endsAt) => {
    const draft = draftFromMatchEdit({ ...matchEditData, form: { ...matchEditData.form, endsAt } });
    expect(draft.endTime).toBe('');
  });
  it('keeps a persisted null image empty instead of injecting sample imagery', () => {
    const startsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const draft = draftFromMatchEdit({
      matchId: 'match-real',
      editable: true,
      lockedReason: null,
      form: {
        sportId: 'sport-futsal',
        regionId: 'region-gangnam',
        title: '실제 매치',
        imageUrl: null,
        startsAt,
        capacity: 10,
        manualPlaceName: '실제 장소',
      },
      status: 'recruiting',
      participantCount: 1,
      version: new Date().toISOString(),
    });

    expect(draft.image).toBe('');
  });

  it('서버에서 주최자 참가를 끈 매치는 수정 draft에서도 제외 상태를 유지한다', () => {
    const startsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const draft = draftFromMatchEdit({
      matchId: 'match-mercenary-only',
      editable: true,
      lockedReason: null,
      form: {
        sportId: 'sport-futsal',
        regionId: 'region-gangnam',
        title: '용병 모집 매치',
        imageUrl: null,
        startsAt,
        capacity: 10,
        hostParticipates: false,
        manualPlaceName: '강남 풋살장',
      },
      status: 'recruiting',
      participantCount: 0,
      version: new Date().toISOString(),
    });

    expect(draft.hostParticipates).toBe(false);
  });

  // 2026-08-27 감사 M-A-personal-match-state: toDateInput()이 toISOString()(UTC)을,
  // toTimeInput()이 toTimeString()(로컬)을 섞어 써서, UTC 자정을 넘어가는 시각(예: KST
  // 00:00~08:59 시작 매치)을 수정 화면에서 열면 날짜만 하루 앞으로 밀렸다. 날짜·시간이
  // 항상 같은(로컬) 기준시에서 나오는지를, 특정 타임존을 가정하지 않고 검증한다 — 기대값도
  // 테스트 실행 호스트의 로컬 getter로 계산해 date와 startTime이 "같은 시계"를 가리키는지 본다.
  it('날짜와 시간이 같은 기준시(로컬)에서 나온다 — UTC 날짜 + 로컬 시각 혼용으로 하루가 밀리지 않는다', () => {
    // UTC 22:00은 UTC보다 앞선(양의 오프셋) 타임존에서는 다음날로 넘어간다 — 이 저장소의
    // 테스트 실행 환경(Asia/Seoul, UTC+9)에서는 2026-09-05T07:00 KST가 된다.
    const start = new Date(Date.UTC(2026, 8, 4, 22, 0, 0));
    const expectedDate = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    const expectedTime = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;

    const draft = draftFromMatchEdit({
      matchId: 'match-early-morning',
      editable: true,
      lockedReason: null,
      form: {
        sportId: 'sport-futsal',
        regionId: 'region-gangnam',
        title: '새벽 축구 매치',
        imageUrl: null,
        startsAt: start.toISOString(),
        capacity: 10,
        manualPlaceName: '조기축구장',
      },
      status: 'recruiting',
      participantCount: 1,
      version: new Date().toISOString(),
    });

    expect(draft.date).toBe(expectedDate);
    expect(draft.startTime).toBe(expectedTime);
  });
});

describe('MatchEditPageClient — 등록 화면과 동일한 단계 이동', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('기존 값을 유지하며 종목부터 확인까지 4단계로 이동한다', async () => {
    render(<MatchEditPageClient matchId="match-edit-1" />);

    await waitFor(() => expect(screen.getByLabelText('제목')).toHaveValue('수정 중인 매치'));
    expect(screen.getByTestId('match-step')).toHaveTextContent('sport');

    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getByTestId('match-step')).toHaveTextContent('info');

    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getByTestId('match-step')).toHaveTextContent('place-time');

    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getByTestId('match-step')).toHaveTextContent('confirm');
  });
});

// Regression: 매치 취소는 되돌리는 API가 없는 파괴적 동작이다 — 신청자 전원이 강제 취소되고
// 알림이 발송된다. '변경사항 저장' 바로 아래 붙은 전폭 버튼이라 오탭 가능성이 높은데도
// 확인 절차 없이 한 번의 탭으로 즉시 실행되던 결함(finding #33)의 회귀 테스트.
describe('MatchEditPageClient — cancel confirmation', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('매치 취소 버튼을 눌러도 확인 전에는 취소 API를 호출하지 않는다', async () => {
    confirmMock.mockResolvedValue(false); // 사용자가 확인 모달에서 '취소'를 누른 경우
    render(<MatchEditPageClient matchId="match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '매치 취소' }));

    await waitFor(() => expect(confirmMock).toHaveBeenCalled());
    expect(cancelMatchMutate).not.toHaveBeenCalled();
  });

  it('확인 모달에서 승인하면 그제서야 취소 API를 호출한다', async () => {
    confirmMock.mockResolvedValue(true);
    render(<MatchEditPageClient matchId="match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '매치 취소' }));

    await waitFor(() => {
      expect(cancelMatchMutate).toHaveBeenCalledWith(
        { reason: 'host_cancelled_from_v1_web' },
        expect.any(Object),
      );
    });
  });
});

// MD-QA #120: 일정·장소를 바꾸면 서버가 확정 참가자 전원을 취소하는데 저장 전에 아무 확인이 없었다.
describe('MatchEditPageClient — 일정·장소 변경 확인', () => {
  const original = {
    participantCount: matchEditData.participantCount,
    hostParticipates: matchEditData.form.hostParticipates,
    startsAt: matchEditData.form.startsAt,
  };

  afterEach(() => {
    cleanup();
    matchEditData.participantCount = original.participantCount;
    matchEditData.form.hostParticipates = original.hostParticipates;
    matchEditData.form.startsAt = original.startsAt;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    matchEditData.participantCount = 4;
    matchEditData.form.hostParticipates = true;
    // 아래 시험들이 고르는 값(06:05)과 다른 시각으로 고정한다. fixture 기본값은 Date.now() 기반이라, 고정하지 않으면
    // 시험이 06:05 에 돌 때 시작 시간이 그대로여서 확인 창이 뜨지 않는다. 입력칸이 로컬 시각이라 setHours 로 맞춘다.
    const start = new Date(original.startsAt);
    start.setHours(10, 0, 0, 0);
    matchEditData.form.startsAt = start.toISOString();
  });

  // 이 파일의 모킹된 화면은 제출 버튼을 submitLabel 과 무관하게 '매치 만들기'로 그린다.
  async function goToPlaceTime() {
    render(<MatchEditPageClient matchId="match-edit-1" />);
    await waitFor(() => expect(screen.getByLabelText('제목')).toHaveValue('수정 중인 매치'));
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getByTestId('match-step')).toHaveTextContent('place-time');
  }

  it('시작 시간을 바꾸면 영향받는 확정 참가자 수를 알리고, 거절하면 저장하지 않는다', async () => {
    confirmMock.mockResolvedValue(false);
    await goToPlaceTime();
    fireEvent.change(screen.getByLabelText('시작 시간'), { target: { value: '06:05' } });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));

    await waitFor(() => expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({
      title: '일정·장소를 바꿀까요?',
      message: expect.stringContaining('확정 참가자 3명'),
    })));
    expect(updateMatchMutate).not.toHaveBeenCalled();
  });

  it('확인하면 저장한다', async () => {
    confirmMock.mockResolvedValue(true);
    await goToPlaceTime();
    fireEvent.change(screen.getByLabelText('시작 시간'), { target: { value: '06:05' } });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));
    await waitFor(() => expect(updateMatchMutate).toHaveBeenCalled());
  });

  it('일정·장소를 그대로 두면 확인 없이 저장한다', async () => {
    await goToPlaceTime();
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));
    await waitFor(() => expect(updateMatchMutate).toHaveBeenCalled());
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('호스트 말고 확정 참가자가 없으면 일정을 바꿔도 확인하지 않는다', async () => {
    matchEditData.participantCount = 1;
    await goToPlaceTime();
    fireEvent.change(screen.getByLabelText('시작 시간'), { target: { value: '06:05' } });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    fireEvent.click(screen.getByRole('button', { name: '매치 만들기' }));
    await waitFor(() => expect(updateMatchMutate).toHaveBeenCalled());
    expect(confirmMock).not.toHaveBeenCalled();
  });
});

/**
 * 모집 마감 / 다시 열기 (2026-09-07 제보 대응).
 *
 * 마감은 두 갈래다 — 호스트가 닫은 status='closed' 와, 마감 시각만 지난 recruiting.
 * 화면에는 둘 다 "신청 마감"으로 보이므로 **두 경우 모두 '모집 다시 열기'** 가 떠야 한다.
 * 한쪽만 처리하면 사용자는 되돌릴 수 없는 매치를 만나게 된다.
 */
describe('MatchEditPageClient — 모집 마감 / 다시 열기', () => {
  const originalStatus = matchEditData.status;
  const originalDeadline = matchEditData.form.deadlineAt;

  afterEach(() => {
    cleanup();
    matchEditData.status = originalStatus;
    matchEditData.form.deadlineAt = originalDeadline;
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('모집 중이면 마감 버튼이 뜨고, 확인 후에만 close API를 호출한다', async () => {
    confirmMock.mockResolvedValue(true);
    render(<MatchEditPageClient matchId="match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '모집 마감' }));

    await waitFor(() => {
      expect(closeMatchMutate).toHaveBeenCalledWith(
        { reason: 'host_closed_from_v1_web' },
        expect.any(Object),
      );
    });
    expect(reopenMatchMutate).not.toHaveBeenCalled();
  });

  it('마감을 확인 모달에서 되돌리면 close API를 호출하지 않는다', async () => {
    confirmMock.mockResolvedValue(false);
    render(<MatchEditPageClient matchId="match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '모집 마감' }));

    await waitFor(() => expect(confirmMock).toHaveBeenCalled());
    expect(closeMatchMutate).not.toHaveBeenCalled();
  });

  it('호스트가 닫은 매치에는 다시 열기 버튼이 뜨고 확인 없이 바로 연다', async () => {
    matchEditData.status = 'closed';
    render(<MatchEditPageClient matchId="match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '모집 다시 열기' }));

    await waitFor(() => {
      expect(reopenMatchMutate).toHaveBeenCalledWith(
        { reason: 'host_reopened_from_v1_web' },
        expect.any(Object),
      );
    });
    expect(closeMatchMutate).not.toHaveBeenCalled();
  });

  it('마감 시각만 지난 recruiting 매치도 다시 열기로 보여준다', async () => {
    matchEditData.status = 'recruiting';
    matchEditData.form.deadlineAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    render(<MatchEditPageClient matchId="match-edit-1" />);

    expect(await screen.findByRole('button', { name: '모집 다시 열기' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '모집 마감' })).toBeNull();
  });
});

/**
 * 2026-09-26 alpha 감사 — 수정 대상을 못 불러오면(권한 없음 등) draft가 초기값에
 * 머무른 채로 빈 폼과 활성 저장/취소 버튼이 그대로 노출됐다. 폼 자체를 그리지 않고
 * ErrorState로 대체해야 한다.
 */
describe('MatchEditPageClient — 수정 대상 로드 실패', () => {
  afterEach(() => {
    matchEditQueryState.isError = false;
    cleanup();
  });

  it('폼 대신 ErrorState를 보여주고, 저장/취소 버튼과 입력 필드를 렌더하지 않는다', async () => {
    matchEditQueryState.isError = true;
    render(<MatchEditPageClient matchId="match-edit-1" />);

    expect(await screen.findByText('수정 권한이 없거나 매치를 불러오지 못했어요.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '매치 만들기' })).toBeNull();
    expect(screen.queryByRole('button', { name: '매치 취소' })).toBeNull();
    expect(screen.queryByLabelText('제목')).toBeNull();
  });

  it('다시 불러오기를 누르면 refetch를 호출한다', async () => {
    matchEditQueryState.isError = true;
    render(<MatchEditPageClient matchId="match-edit-1" />);

    fireEvent.click(await screen.findByRole('button', { name: '다시 불러오기' }));

    expect(matchEditRefetch).toHaveBeenCalled();
  });
});
