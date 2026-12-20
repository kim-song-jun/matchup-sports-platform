/**
 * D1 — "자동 생성"을 되돌리는 흐름의 어드민 쪽 계약.
 *
 * 고치기 전 흐름: 이미 대진이 있는 조에서 자동 생성을 누르면 "이미 대진이 있어요. 교체할까요?"
 * 만 묻고, 예라고 답한 운영자를 곧바로 409 토스트("해당 경기를 먼저 정리해주세요")로
 * 떨어뜨렸다 — 무엇이 사라지는지도 안 알려주고, 정리할 방법도 없었다.
 *
 * 여기서 검증하는 것 세 가지:
 *  ① 교체할 수 있는 조에서는 **몇 개가 삭제되는지** 확인 모달에 나오고, 확인해야만
 *     replaceExisting=true 로 재요청한다.
 *  ② 교체할 수 없는 조에서는 **확인 모달을 아예 띄우지 않고** 이유를 알려준다.
 *  ③ 대진 삭제가 서버에서 막히면 그 이유가 토스트에 그대로 나온다 — 예전에는 같은 클릭이
 *     매핑 없는 500 으로 끝나 운영자가 "서버 오류" 만 봤다.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1CreateFixtureResponse, V1AdminBracketFixture, V1AdminBracketFixtureGame, V1AdminTournamentBracket, V1AdminTournamentRegistration } from '@/types/api';
import { makeGame, makeSlot } from '@/test/bracket-canvas-fixtures';
import { V1ApiError } from '@/lib/api-client';
import { BracketTab, describeLeagueReplace } from './bracket-tab';

const v1Post = vi.fn();
const assignSlotAsync = vi.fn();
const swapSidesMutate = vi.fn();

vi.mock('@/lib/api-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-client')>();
  return { ...actual, v1Post: (...args: unknown[]) => v1Post(...args) };
});

/** 테스트마다 바꿔 끼우는 대진 목록 — 아래 useV1AdminBracket 목이 이 값을 읽는다. */
let bracketFixtures: V1AdminBracketFixture[] = [];
let createdFixtureReadError: Error | null = null;
let createdFixtureMissing = false;
let bracketSlots: NonNullable<V1AdminTournamentBracket['slots']> = [];

function fixtureRow(overrides: Partial<V1AdminBracketFixture>): V1AdminBracketFixture {
  return {
    id: 'fx-1',
    tournamentId: 't-1',
    groupId: 'group-a',
    round: 'league_r1',
    fixtureNumber: 1,
    legNumber: 1,
    parentFixtureId: null,
    homeRegistrationId: 'r1',
    awayRegistrationId: 'r2',
    homeSlotId: null,
    awaySlotId: null,
    bracketSources: [],
    homeTeamName: '강남FC',
    awayTeamName: '서초유나이티드',
    scheduledAt: null,
    venue: null,
    status: 'scheduled',
    result: null,
    game: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  } as unknown as V1AdminBracketFixture;
}

const bracket: V1AdminTournamentBracket = {
  groups: [
    {
      id: 'group-a',
      tournamentId: 't-1',
      name: 'A조',
      phase: 'group',
      sortOrder: 0,
      advanceCount: 2,
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
      groupTeams: [
        { id: 'gt-1', groupId: 'group-a', registrationId: 'r1', teamName: '강남FC', sortOrder: 0 },
        { id: 'gt-2', groupId: 'group-a', registrationId: 'r2', teamName: '서초유나이티드', sortOrder: 1 },
      ],
    },
  ],
  standings: [],
} as unknown as V1AdminTournamentBracket;

/** `deleteFixture.mutate(id, { onSuccess, onError })` 를 테스트마다 다르게 응답시킨다. */
const deleteFixtureMutate = vi.fn();
const createFixtureMutate = vi.fn();
let bracketGroups = bracket.groups;
/** `updateFixture.mutate(body, { onSuccess, onError })` — 실제로 보낸 payload를 검증하는 데 쓴다. */
const updateFixtureMutate = vi.fn();
const updateGroupMutate = vi.fn();

const minutes = (values: number[]) => values.map((durationMinutes, index) => ({
  code: values.length === 1 ? 'SINGLE_PERIOD' : index === 0 ? 'FIRST_HALF' : 'SECOND_HALF',
  label: values.length === 1 ? '단일' : index === 0 ? '전반' : '후반', durationMinutes, extraTime: false,
}));

describe('BracketTab — 경기 방식(이 경기·이 조만)', () => {
  beforeEach(() => {
    bracketFixtures = [fixtureRow({ fixtureNumber: 1 })];
    bracketGroups = bracket.groups;
    updateFixtureMutate.mockReset().mockImplementation((_payload, options) => options.onSuccess({ startedTeamChange: null }));
    updateGroupMutate.mockReset().mockImplementation((_payload, options) => options.onSuccess());
    periodMocks.mutateAsync.mockReset().mockResolvedValue({});
    periodMocks.match = {
      tournamentId: 't-1', teamMatchId: 'fx-1', expectedVersion: 'v-1', overridden: false, editable: true,
      periods: minutes([15]), legacyPeriodCount: null,
      inherited: { source: 'stage', phase: 'group', groupName: 'A조', periods: minutes([15]), legacyPeriodCount: null },
    };
    periodMocks.settings = {
      tournamentId: 't-1', kind: 'regular_tournament', competitionConfigVersionId: 'c-1', expectedVersion: 'v-2',
      periods: minutes([20, 20]), legacyPeriodCount: null, requiresDurationInput: false,
      stageOverrides: [{ phase: 'group', competitionConfigVersionId: 'c-g', periods: minutes([15]), legacyPeriodCount: null }],
      groupOverrides: [],
    };
  });
  afterEach(() => { periodMocks.match = null; periodMocks.settings = null; });
  const openFixture = () => {
    clickFixtureMenu('A조 · 조별리그 1라운드 1번 경기 더보기', '경기 수정');
    return screen.findByRole('dialog', { name: '경기 수정' });
  };

  it('위 설정 값을 보여 주고, 이 경기만 전·후반으로 바꾸면 그 경기에만 저장한다', async () => {
    const toast = renderTab();
    const dialog = await openFixture();
    const inherit = within(dialog).getByRole('radio', { name: /위 설정 따르기/ });
    expect(inherit).toBeChecked();
    expect(inherit.closest('label')).toHaveTextContent('조별리그 설정 · 단판 15분');
    fireEvent.click(within(dialog).getByRole('radio', { name: '이 경기만 따로' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '전·후반' }));
    fireEvent.change(within(dialog).getByLabelText('전반 (분)'), { target: { value: '10' } });
    fireEvent.change(within(dialog).getByLabelText('후반 (분)'), { target: { value: '10' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '경기 수정' })).not.toBeInTheDocument());
    expect(periodMocks.mutateAsync).toHaveBeenCalledWith({
      expectedVersion: 'v-1', teamMatchId: 'fx-1', periods: [{ durationMinutes: 10 }, { durationMinutes: 10 }],
    });
    expect(periodMocks.mutateAsync.mock.calls[0][0]).not.toHaveProperty('phase');
    expect(toast).toHaveBeenCalledWith('경기 정보를 수정했어요.', 'success');
  });

  it('경기 방식을 그대로 두면 경기 시간 저장을 보내지 않는다', async () => {
    renderTab();
    const dialog = await openFixture();
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    expect(screen.queryByRole('dialog', { name: '경기 수정' })).not.toBeInTheDocument();
    expect(periodMocks.mutateAsync).not.toHaveBeenCalled();
  });

  it('경기 방식만 실패하면 창을 닫지 않고 경기 정보는 저장됐다고 알린다', async () => {
    periodMocks.mutateAsync.mockRejectedValue(new Error('이미 시작했거나 끝난 경기는 경기 방식을 바꿀 수 없어요.'));
    const toast = renderTab();
    const dialog = await openFixture();
    fireEvent.click(within(dialog).getByRole('radio', { name: '이 경기만 따로' }));
    fireEvent.change(within(dialog).getByLabelText('단판 (분)'), { target: { value: '12' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('경기 정보는 저장됐어요. 경기 방식은 저장하지 못했어요'), 'error'));
    expect(dialog).toBeInTheDocument();
  });

  it('따로 정한 경기는 위 설정 따르기로 되돌릴 수 있고, 시작한 경기는 바꿀 수 없다', async () => {
    periodMocks.match = { ...periodMocks.match, overridden: true, periods: minutes([12]) };
    renderTab();
    const dialog = await openFixture();
    expect(within(dialog).getByRole('radio', { name: '이 경기만 따로' })).toBeChecked();
    fireEvent.click(within(dialog).getByRole('radio', { name: /위 설정 따르기/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(periodMocks.mutateAsync).toHaveBeenCalledWith({ expectedVersion: 'v-1', teamMatchId: 'fx-1', inheritDefault: true }));

    cleanup();
    periodMocks.match = { ...periodMocks.match, overridden: false, editable: false };
    renderTab();
    const locked = await openFixture();
    expect(within(locked).getByRole('radio', { name: /위 설정 따르기/ })).toBeDisabled();
    expect(locked).toHaveTextContent('이미 시작했거나 끝난 경기라 경기 방식을 바꿀 수 없어요.');
  });

  it('조 수정에서는 조별리그 설정을 보여 주고 이 조에만 저장한다', async () => {
    renderTab();
    fireEvent.click(screen.getAllByRole('button', { name: 'A조 수정' })[0]);
    const dialog = await screen.findByRole('dialog', { name: '조 수정' });
    const inherit = within(dialog).getByRole('radio', { name: /조별리그 설정 따르기/ });
    expect(inherit.closest('label')).toHaveTextContent('단판 15분');
    fireEvent.click(within(dialog).getByRole('radio', { name: '이 조만 따로' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '전·후반' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(periodMocks.mutateAsync).toHaveBeenCalledWith({
      expectedVersion: 'v-2', groupId: 'group-a', periods: [{ durationMinutes: 8 }, { durationMinutes: 7 }],
    }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '조 수정' })).not.toBeInTheDocument());
  });
});

describe('BracketTab — 대진 번호 수정', () => {
  beforeEach(() => {
    bracketFixtures = [fixtureRow({ fixtureNumber: 1 })];
    bracketGroups = bracket.groups;
    updateFixtureMutate.mockReset();
  });
  async function openNumberEdit() {
    clickFixtureMenu('A조 · 조별리그 1라운드 1번 경기 더보기', '경기 수정');
    return screen.findByRole('dialog', { name: '경기 수정' });
  }
  it('현재 번호를 채우고 새 번호를 실제 수정 payload로 보내며 성공 후 목록을 갱신한다', async () => {
    const toast = renderTab();
    const dialog = await openNumberEdit();
    const input = within(dialog).getByLabelText('대진 번호');
    expect(input).toHaveValue(1);
    fireEvent.change(input, { target: { value: '7' } });
    updateFixtureMutate.mockImplementation((payload, options) => {
      bracketFixtures = bracketFixtures.map((fixture) => fixture.id === payload.fixtureId ? { ...fixture, fixtureNumber: payload.fixtureNumber } : fixture);
      options.onSuccess({ startedTeamChange: null });
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    expect(updateFixtureMutate.mock.calls[0][0]).toMatchObject({ fixtureId: 'fx-1', fixtureNumber: 7 });
    expect(updateFixtureMutate.mock.calls[0][0]).not.toHaveProperty('homeRegistrationId');
    expect(updateFixtureMutate.mock.calls[0][0]).not.toHaveProperty('awayRegistrationId');
    expect(screen.queryByRole('dialog', { name: '경기 수정' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'A조 · 조별리그 1라운드 7번 경기 더보기' }).length).toBeGreaterThan(0);
    expect(toast).toHaveBeenCalledWith('경기 정보를 수정했어요.', 'success');
  });
  it.each(['', '0', '1.5', '2147483648'])('잘못된 입력 %s는 요청 없이 수정 창을 유지한다', async (value) => {
    const toast = renderTab();
    const dialog = await openNumberEdit();
    fireEvent.change(within(dialog).getByLabelText('대진 번호'), { target: { value } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    expect(updateFixtureMutate).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('정수'), 'error');
    expect(dialog).toBeInTheDocument();
  });
  it('서버의 중복 번호 오류와 입력을 유지하고 성공으로 표시하지 않는다', async () => {
    const message = '같은 라운드·차수에서 이미 사용 중인 대진 번호예요.';
    updateFixtureMutate.mockImplementation((_payload, options) => options.onError(new Error(message)));
    const toast = renderTab();
    const dialog = await openNumberEdit();
    fireEvent.change(within(dialog).getByLabelText('대진 번호'), { target: { value: '2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(message, 'error'));
    expect(within(dialog).getByLabelText('대진 번호')).toHaveValue(2);
    expect(dialog).toBeInTheDocument();
  });

  it('slot에 연결된 팀은 assignment API로 저장하고 일반 fixture PATCH에는 보내지 않는다', async () => {
    bracketFixtures = [fixtureRow({ homeSlotId: 'slot-home', awaySlotId: null })];
    assignSlotAsync.mockReset().mockResolvedValue(undefined);
    const registrations = [
      confirmedRegistration({ id: 'r1', teamName: '강남FC' }),
      confirmedRegistration({ id: 'r3', teamName: '마포FC' }),
    ];
    renderTab(vi.fn(), registrations);
    const dialog = await openNumberEdit();
    fireEvent.click(within(dialog).getAllByRole('button', { name: '선택 해제' })[0]);
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(assignSlotAsync).toHaveBeenCalledWith({ slotId: 'slot-home', registrationId: null }));
    expect(updateFixtureMutate).not.toHaveBeenCalled();
  });
});

function noopMutation() {
  return { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
}

vi.mock('@/hooks/use-v1-api', () => ({
  useV1TournamentFields: () => ({ data: { items: [{ id: 'field-a', name: 'A구장', active: true }] }, isPending: false, isError: false }),
  useV1PlaceSearch: () => ({ data: undefined, isFetching: false, isError: false, error: null }),
  useV1PublicKakaoMapsKey: () => ({ data: { kakaoMapsJsKey: null }, isLoading: false }),
}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminBracket: () => ({
    data: { ...bracket, groups: bracketGroups, fixtures: bracketFixtures, slots: bracketSlots },
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(() => Promise.resolve(createdFixtureReadError
      ? { isError: true, error: createdFixtureReadError }
      : { data: { ...bracket, groups: bracketGroups, fixtures: createdFixtureMissing ? [] : bracketFixtures } })),
  }),
  useV1PublishTournamentBracket: noopMutation,
  useV1UnpublishTournamentBracket: noopMutation,
  useV1CreateGroup: noopMutation,
  useV1AssignGroupTeam: noopMutation,
  useV1CreateFixture: () => ({ mutate: createFixtureMutate, isPending: false }),
  useV1CreateBracketBye: noopMutation,
  useV1RecalculateStandings: noopMutation,
  useV1UpdateFixture: () => ({ mutate: updateFixtureMutate, mutateAsync: vi.fn(), isPending: false }),
  useV1DeleteFixture: () => ({ mutate: deleteFixtureMutate, mutateAsync: vi.fn(), isPending: false }),
  useV1UpdateGroup: () => ({ mutate: updateGroupMutate, isPending: false }),
  useV1DeleteGroup: noopMutation,
  useV1RemoveGroupTeam: noopMutation,
}));

/** 경기 방식 칸이 읽는 서버 값 — null 이면 불러오는 중으로 둔다. */
const periodMocks = vi.hoisted(() => ({
  match: null as null | Record<string, unknown>,
  settings: null as null | Record<string, unknown>,
  mutateAsync: vi.fn(),
}));
vi.mock('@/hooks/use-tournament-period-settings', () => ({
  useTournamentMatchPeriods: (_tournamentId: string, teamMatchId: string | null) => ({
    data: teamMatchId && periodMocks.match ? periodMocks.match : undefined, isPending: !periodMocks.match, isError: false,
  }),
  useTournamentPeriodSettings: () => ({ data: periodMocks.settings ?? undefined, isPending: !periodMocks.settings, isError: false }),
  useUpdateTournamentPeriodSettings: () => ({ mutateAsync: periodMocks.mutateAsync, isPending: false }),
}));

vi.mock('@/hooks/use-v1-bracket-canvas', () => ({
  useV1AssignTournamentSlot: () => ({ mutateAsync: assignSlotAsync, isPending: false }),
  useV1SwapTournamentFixtureSides: () => ({ mutate: swapSidesMutate, isPending: false }),
}));

function alreadyExists(details: Record<string, unknown>) {
  return new V1ApiError({
    statusCode: 409,
    code: 'LEAGUE_FIXTURES_ALREADY_EXIST',
    message: '이미 대진이 있어요. 다시 만들려면 기존 대진을 교체해주세요.',
    details,
    requestId: 'req-1',
    timestamp: '2026-08-27T00:00:00.000Z',
  } as unknown as ConstructorParameters<typeof V1ApiError>[0]);
}

function renderTab(showToast = vi.fn(), registrations: V1AdminTournamentRegistration[] = [], unscheduledOnly = false) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><BracketTab
      tournamentId="t-1"
      showToast={showToast}
      registrations={registrations}
      canWrite
      unscheduledOnly={unscheduledOnly}
    /></QueryClientProvider>,
  );
  return showToast;
}

function clickFixtureMenu(moreName: string | RegExp, itemName: string | RegExp) {
  fireEvent.click(screen.getAllByRole('button', { name: moreName })[0]);
  fireEvent.click(screen.getByRole('button', { name: itemName }));
}

it('조별 목록 수정창에서도 현재 경기를 기준으로 교환 상대를 고를 수 있다', () => {
  bracketFixtures = [fixtureRow({ id: 'f1', game: makeGame() }), fixtureRow({ id: 'f2', fixtureNumber: 2, game: makeGame({ id: 'g2' }) })];
  renderTab();
  clickFixtureMenu(/1번 경기 더보기$/, '경기 수정');
  const controls = within(screen.getByRole('dialog', { name: '경기 수정' })).getByRole('region', { name: '조별 팀 변경·교환' });
  fireEvent.click(within(controls).getByRole('button', { name: '팀 조합 교환' }));
  expect(within(controls).getByRole('button', { name: /2번 경기/ })).toBeEnabled();
});

describe('BracketTab — 결선 슬롯과 경기 배정 상태', () => {
  afterEach(() => {
    bracketGroups = bracket.groups;
    bracketFixtures = [];
    bracketSlots = [];
  });

  it('조별과 결선 단계를 구분하고 배정된 슬롯 및 결과 확정 경기를 준비 상태로 표시한다', () => {
    const group = bracket.groups[0];
    const semi = { ...group, id: 'semi', name: '4강', phase: 'semi' as const, groupTeams: [] };
    const final = { ...group, id: 'final', name: '결승', phase: 'final' as const, groupTeams: [] };
    bracketGroups = [group, semi, final];
    bracketSlots = [
      makeSlot({ id: 's1', kind: 'GROUP_RANK', groupId: 'semi', sourceGroupId: group.id, registrationId: 'r1', teamName: '강남FC' }),
      makeSlot({ id: 's2', kind: 'GROUP_RANK', groupId: 'semi', sourceGroupId: group.id, registrationId: 'r2', teamName: '서초FC' }),
      makeSlot({ id: 's3', kind: 'GROUP_RANK', groupId: 'semi', sourceGroupId: group.id, registrationId: 'r3', teamName: '마포FC' }),
      makeSlot({ id: 's4', kind: 'GROUP_RANK', groupId: 'semi', sourceGroupId: group.id, registrationId: 'r4', teamName: '송파FC' }),
    ];
    bracketFixtures = [
      fixtureRow({ id: 'group-fx', groupId: group.id }),
      fixtureRow({ id: 'semi-1', groupId: semi.id, round: '4강', homeSlotId: 's1', awaySlotId: 's2', homeRegistrationId: 'r1', awayRegistrationId: 'r2', game: makeGame({ state: 'ENDED', hasOfficialResult: true }) }),
      fixtureRow({ id: 'semi-2', groupId: semi.id, round: '4강', homeSlotId: 's3', awaySlotId: 's4', homeRegistrationId: 'r3', awayRegistrationId: 'r4', game: makeGame({ state: 'ENDED', hasOfficialResult: true }) }),
      fixtureRow({ id: 'final-fx', groupId: final.id, round: '결승', homeRegistrationId: 'r1', awayRegistrationId: 'r3', game: makeGame({ state: 'ENDED', hasOfficialResult: true }) }),
    ];
    renderTab();

    expect(screen.getByText(/1개 조.*2개 결선/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /4강.*4팀 배정됨.*대진 2경기/ })).toHaveTextContent('준비완료');
    expect(screen.getByRole('button', { name: /결승.*2팀 배정됨.*대진 1경기/ })).toHaveTextContent('준비완료');
    fireEvent.click(screen.getByRole('button', { name: /4강.*4팀 배정됨/ }));
    expect(screen.queryByText('아직 배정된 팀이 없어요')).not.toBeInTheDocument();
    expect(screen.queryByText(/예선 상위 진출팀이에요/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '대진 자동 생성' })).not.toBeInTheDocument();
  });
});

describe('BracketTab — 진출 연결 출처 선택', () => {
  afterEach(() => {
    bracketGroups = bracket.groups;
    bracketFixtures = [];
    bracketSlots = [];
  });

  it('반대편에서 선택한 경기 출처를 목록에서 제외한다', async () => {
    const quarter = { ...bracket.groups[0], id: 'quarter', name: '8강', phase: 'quarter', sortOrder: 0 } as unknown as typeof bracket.groups[number];
    const semi = { ...bracket.groups[0], id: 'semi', name: '4강', phase: 'semi', sortOrder: 1 } as unknown as typeof bracket.groups[number];
    const target = fixtureRow({ id: 'semi-fixture', groupId: semi.id, round: '4강', fixtureNumber: 3, game: makeGame() });
    const q1 = fixtureRow({ id: 'q1', groupId: quarter.id, round: '8강', fixtureNumber: 1, game: makeGame() });
    const q2 = fixtureRow({ id: 'q2', groupId: quarter.id, round: '8강', fixtureNumber: 2, game: makeGame() });
    bracketGroups = [quarter, semi];
    bracketFixtures = [target, q1, q2];
    bracketSlots = [];
    renderTab();

    clickFixtureMenu('4강 3번 경기 더보기', '진출 연결');
    const dialog = await screen.findByRole('dialog', { name: '진출 경기 연결' });
    expect(dialog).toHaveTextContent('미정 자리에 이전 경기 승자를 이어요. 결과가 확정되면 팀이 저절로 들어가요.');
    expect(dialog).not.toHaveTextContent('기존 진출 처리');
    fireEvent.change(within(dialog).getByLabelText('홈 자리'), { target: { value: 'q1' } });
    const away = within(dialog).getByLabelText('원정 자리') as HTMLSelectElement;
    expect(Array.from(away.options).map((option) => option.value)).toEqual(['', 'q2']);
  });
});

function confirmedRegistration(overrides: Partial<V1AdminTournamentRegistration>): V1AdminTournamentRegistration {
  return {
    id: 'r1',
    tournamentId: 't-1',
    teamId: 'team-1',
    teamName: '팀',
    appliedByUserId: 'u-1',
    status: 'confirmed',
    depositorName: null,
    agreedRules: true,
    agreedPrivacy: true,
    agreedRefund: true,
    agreedMediaConsent: true,
    confirmedAt: '2026-08-01T00:00:00.000Z',
    rosterLockedAt: null,
    rosterDeadlineOverrideAt: null,
    cancelRequestedAt: null,
    cancelReason: null,
    adminCancelReason: null,
    cancelOutcome: null,
    playerCount: 5,
    payment: null,
    paymentInstructions: null,
    confirmedByAdminUserId: 'admin-1',
    ...overrides,
  } as unknown as V1AdminTournamentRegistration;
}

/** 조 카드의 "대진 자동 생성" → 회전 수 모달의 "자동 생성" 까지 눌러 준다. */
async function startAutoGenerate() {
  fireEvent.click(screen.getByRole('button', { name: '대진 자동 생성' }));
  const submit = await screen.findByRole('button', { name: '자동 생성' });
  // 클릭이 비동기 핸들러를 태우므로 act 로 감싸 그 안의 상태 갱신까지 흘려보낸다.
  await act(async () => {
    fireEvent.click(submit);
  });
}

describe('BracketTab — 조별리그 대진 교체 확인', () => {
  beforeEach(() => {
    bracketFixtures = [];
    // clearAllMocks 는 호출 기록만 지우고 mockRejectedValueOnce 대기열은 남긴다 —
    // 앞 테스트가 다 소비하지 못한 응답이 다음 테스트로 새면 엉뚱한 이유로 통과/실패한다.
    v1Post.mockReset();
    vi.clearAllMocks();
  });

  it('교체 가능한 조에서는 무엇이 몇 개 취소되는지 보여주고, 확인해야 replaceExisting=true 로 재요청한다', async () => {
    v1Post
      .mockRejectedValueOnce(
        alreadyExists({
          existingFixtureCount: 56,
          fixturesWithResultCount: 0,
          blockedFixtureCount: 0,
          deletableFixtureCount: 56,
          blockedFixtures: [],
          replaceable: true,
        }),
      )
      .mockResolvedValueOnce({ created: 1, deleted: 56, perTeamMatches: 1, rounds: 1, warnings: [] });

    renderTab();
    await startAutoGenerate();

    const dialog = await screen.findByRole('dialog', { name: '대진 교체' });
    expect(dialog).toHaveTextContent('기존 대진 56개');
    expect(dialog).toHaveTextContent('모두 삭제되고');
    expect(dialog).toHaveTextContent('되돌릴 수 없어요');

    // 확인 전에는 두 번째 요청이 나가면 안 된다.
    expect(v1Post).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '교체' }));

    await waitFor(() => expect(v1Post).toHaveBeenCalledTimes(2));
    expect(v1Post.mock.calls[0][1]).toMatchObject({ replaceExisting: false });
    expect(v1Post.mock.calls[1][1]).toMatchObject({ replaceExisting: true });
  });

  it('취소를 누르면 교체 요청을 보내지 않는다', async () => {
    v1Post.mockRejectedValueOnce(
      alreadyExists({
        existingFixtureCount: 6,
        fixturesWithResultCount: 0,
        blockedFixtureCount: 0,
        deletableFixtureCount: 6,
        blockedFixtures: [],
        replaceable: true,
      }),
    );

    renderTab();
    await startAutoGenerate();

    // 회전 수 모달도 열려 있어 "취소"가 두 개다 — 확인 대화상자 안의 것만 누른다.
    const dialog = await screen.findByRole('dialog', { name: '대진 교체' });
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '대진 교체' })).not.toBeInTheDocument(),
    );
    expect(v1Post).toHaveBeenCalledTimes(1);
  });

  it('교체할 수 없는 조에서는 확인 모달 대신 이유를 알려준다', async () => {
    v1Post.mockRejectedValueOnce(
      alreadyExists({
        existingFixtureCount: 28,
        fixturesWithResultCount: 2,
        blockedFixtureCount: 28,
        deletableFixtureCount: 0,
        blockedFixtures: [{ round: 'league_r1', fixtureNumber: 1, legNumber: 1, reasons: ['game'] }],
        replaceable: false,
      }),
    );

    const showToast = renderTab();
    await startAutoGenerate();

    await waitFor(() => expect(showToast).toHaveBeenCalled());
    // 생성 플래그가 풀릴 때까지 기다린다(버튼 라벨이 '생성 중…' → '자동 생성' 으로 돌아온다).
    await waitFor(() => expect(screen.getByRole('button', { name: '자동 생성' })).toBeEnabled());
    const [message, tone] = showToast.mock.calls.at(-1)!;
    expect(message).toContain('결과가 확정된 경기 2개');
    expect(message).toContain('지울 수 없는 대진 28개');
    expect(tone).toBe('error');
    // 답이 정해진 질문을 다시 묻지 않는다.
    expect(screen.queryByRole('dialog', { name: '대진 교체' })).not.toBeInTheDocument();
    expect(v1Post).toHaveBeenCalledTimes(1);
  });
});

describe('BracketTab — 대진 삭제 거절 안내', () => {
  beforeEach(() => {
    bracketFixtures = [];
    v1Post.mockReset();
    vi.clearAllMocks();
    deleteFixtureMutate.mockReset();
  });

  // 대회 경기는 만들어질 때 항상 게임과 감사 기록을 동반하므로 실제로는 대부분 지울 수 없다.
  // 목록 응답에는 그 사실이 없어 버튼을 미리 감출 수 없다 — 대신 서버가 무엇이 막는지 알려
  // 주면 그 문구가 그대로 운영자에게 도달해야 한다. 예전에는 "서버 오류" 로 끝났다.
  it('서버가 막는 이유를 알려주면 그 문구를 그대로 보여준다', async () => {
    bracketFixtures = [fixtureRow({ id: 'fx-1', fixtureNumber: 1 })];
    deleteFixtureMutate.mockImplementation((_id: string, opts: { onError: (err: unknown) => void }) => {
      opts.onError(
        new V1ApiError({
          statusCode: 409,
          code: 'FIXTURE_NOT_DELETABLE',
          message: '경기 기록·운영 감사 기록이 남아 있어 이 경기를 지울 수 없어요. 팀이나 일시를 바꾸려면 "수정" 을 이용해주세요.',
          details: { reasons: ['game', 'operation_audit'] },
          requestId: 'req-1',
          timestamp: '2026-08-27T00:00:00.000Z',
        } as unknown as ConstructorParameters<typeof V1ApiError>[0]),
      );
    });
    const showToast = renderTab();

    // AdminDataTable 은 데스크톱 <table> 과 모바일 카드 스택을 둘 다 렌더하므로 같은 버튼이
    // 여러 번 나온다 — 첫 번째만 누른다.
    const moreButtons = screen.getAllByRole('button', { name: 'A조 · 조별리그 1라운드 1번 경기 더보기' });
    expect(moreButtons.length).toBeGreaterThan(0);
    await act(async () => {
      fireEvent.click(moreButtons[0]);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '경기 삭제' }));
    });
    const dialog = await screen.findByRole('dialog', { name: '경기 삭제' });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: '삭제' }));
    });

    await waitFor(() => expect(showToast).toHaveBeenCalled());
    const [message, tone] = showToast.mock.calls.at(-1)!;
    expect(message).toContain('경기 기록');
    expect(message).not.toContain('실패했어요');
    expect(tone).toBe('error');
  });

  // 결과가 이미 기록된 경기는 예전부터 삭제 버튼 자체를 내보내지 않는다.
  it('결과가 기록된 경기에는 삭제 버튼을 내보내지 않는다', () => {
    bracketFixtures = [
      fixtureRow({
        id: 'fx-done',
        fixtureNumber: 1,
        result: {
          id: 'r-1',
          fixtureId: 'fx-done',
          homeScore: 2,
          awayScore: 1,
          hasPenalty: false,
          homePenaltyScore: null,
          awayPenaltyScore: null,
          note: null,
          outcomeReason: 'NORMAL',
          recordedAt: '2026-08-01T00:00:00.000Z',
          createdAt: '2026-08-01T00:00:00.000Z',
          updatedAt: '2026-08-01T00:00:00.000Z',
          goals: [],
        },
      }),
    ];
    renderTab();

    fireEvent.click(screen.getAllByRole('button', { name: 'A조 · 조별리그 1라운드 1번 경기 더보기' })[0]);
    expect(screen.queryByRole('button', { name: '경기 삭제' })).not.toBeInTheDocument();
  });
});

// W9-V2 — 모든 조를 한 표에 섞는 "경기 일정 전체보기" 가 라운드 키(`league_r1`)를 그대로 찍었다.
describe('BracketTab — 경기 일정 전체보기의 경기 이름', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    bracketGroups = bracket.groups;
    bracketFixtures = [];
  });

  it('조별 경기는 조 이름과 라운드를, 조 없는 결선은 라운드만 쓴다', () => {
    bracketFixtures = [
      fixtureRow({ id: 'fx-1', round: 'league_r1', fixtureNumber: 1 }),
      fixtureRow({ id: 'fx-2', groupId: null, round: 'semi', fixtureNumber: 2, legNumber: 2 }),
    ];
    renderTab();

    expect(screen.getAllByText('A조 · 조별리그 1라운드').length).toBeGreaterThan(0);
    expect(screen.getAllByText('4강 2차').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: '4강 2차 2번 경기 더보기' }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/league_r/)).not.toBeInTheDocument();
  });

  it('모바일 경기 카드에서도 홈·원정과 운영 및 결과 확정 작업을 함께 제공한다', () => {
    bracketGroups = bracket.groups;
    bracketFixtures = [fixtureRow({ id: 'mobile-fx', fixtureNumber: 1, venue: 'A구장' })];
    renderTab();

    const section = screen.getByRole('heading', { name: '경기 일정 전체보기' }).parentElement;
    if (!section) throw new Error('경기 일정 섹션을 찾지 못했어요.');
    const cardList = within(section).getByRole('list');
    expect(cardList).toHaveClass('md:hidden');
    const card = within(cardList).getByRole('listitem');
    expect(within(card).getByText('강남FC')).toBeInTheDocument();
    expect(within(card).getByText('서초유나이티드')).toBeInTheDocument();
    expect(within(card).getByText(/A구장/)).toBeInTheDocument();
    const moreTrigger = within(card).getByRole('button', { name: 'A조 · 조별리그 1라운드 1번 경기 더보기' });
    expect(moreTrigger).toBeInTheDocument();
    const operate = within(card).getByRole('link', { name: 'A조 · 조별리그 1라운드 1번 경기 운영 콘솔 열기' });
    expect(operate).toHaveAttribute('href', '/admin/live/t-1/fixtures/mobile-fx/operate');
    fireEvent.click(moreTrigger);
    expect(screen.getByRole('button', { name: '경기 수정' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '결과 확정하러 가기' }))
      .toHaveAttribute('href', '/admin/live/t-1/results?fixtureId=mobile-fx');
  });

  it('결과가 있는 모바일 경기 카드에는 점수와 해당 경기 결과 고치기 링크를 표시한다', () => {
    bracketGroups = bracket.groups;
    bracketFixtures = [fixtureRow({
      id: 'mobile-done',
      result: {
        id: 'result-1', fixtureId: 'mobile-done', homeScore: 2, awayScore: 1,
        hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null,
        note: null, outcomeReason: 'NORMAL', recordedAt: '2026-08-01T00:00:00.000Z',
        createdAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z', goals: [],
      },
    })];
    renderTab();

    const section = screen.getByRole('heading', { name: '경기 일정 전체보기' }).parentElement;
    if (!section) throw new Error('경기 일정 섹션을 찾지 못했어요.');
    const card = within(within(section).getByRole('list')).getByRole('listitem');
    expect(within(card).getByText('2 : 1')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'A조 · 조별리그 1라운드 1번 경기 결과 고치기' }))
      .toHaveAttribute('href', '/admin/live/t-1/results?fixtureId=mobile-done');
    expect(within(card).queryByRole('button', { name: 'A조 · 조별리그 1라운드 1번 경기 삭제' }))
      .not.toBeInTheDocument();
  });

  it('모바일 카드의 긴 공백 없는 조 이름과 구장명도 줄바꿈할 수 있다', () => {
    const longGroupName = '가'.repeat(60);
    const longVenue = '나'.repeat(200);
    bracketGroups = [{ ...bracket.groups[0], name: longGroupName }];
    bracketFixtures = [fixtureRow({ id: 'long-fixture', venue: longVenue })];
    renderTab();

    const section = screen.getByRole('heading', { name: '경기 일정 전체보기' }).parentElement;
    if (!section) throw new Error('경기 일정 섹션을 찾지 못했어요.');
    const card = within(within(section).getByRole('list')).getByRole('listitem');
    expect(within(card).getByText(new RegExp(longGroupName))).toHaveClass('break-words');
    expect(within(card).getByText(new RegExp(longVenue))).toHaveClass('break-words');
  });
});

describe('describeLeagueReplace', () => {
  it('details 가 없으면 숫자를 지어내지 않는다', () => {
    const prompt = describeLeagueReplace(undefined);
    expect(prompt.replaceable).toBe(true);
    expect(prompt.message).not.toMatch(/\d/);
  });

  it('숫자가 아닌 값이 섞여 있어도 0으로 읽고 문구를 만든다', () => {
    const prompt = describeLeagueReplace({
      existingFixtureCount: '28',
      blockedFixtureCount: null,
      replaceable: true,
    });
    expect(prompt.replaceable).toBe(true);
    expect(prompt.message).toContain('기존 대진 0개');
  });

  // 막힌 이유가 결과 확정 하나뿐이면 "지울 수 없는 대진 N개" 를 덧붙이지 않는다 — 0개라고
  // 말하거나 없는 사유를 지어내면 운영자가 엉뚱한 곳을 찾는다.
  it('막힌 사유가 하나면 그 하나만 말한다', () => {
    const prompt = describeLeagueReplace({
      existingFixtureCount: 6,
      fixturesWithResultCount: 3,
      blockedFixtureCount: 0,
      replaceable: false,
    });
    expect(prompt.replaceable).toBe(false);
    expect(prompt.message).toContain('결과가 확정된 경기 3개');
    expect(prompt.message).not.toContain('지울 수 없는 대진');
  });
});

/**
 * 경기 수정 모달 — 팀을 '미정'으로 되돌리는 해제(TBD) 전송 계약.
 *
 * 고치기 전 흐름: 홈/원정 팀을 '미정'으로 되돌려 저장하면 '수정했어요' 토스트는 뜨지만
 * homeRegistrationId 필드 자체가 요청 바디에서 통째로 빠져(빈 문자열이 falsy라 걸러짐)
 * 서버가 '미변경'으로 읽었다 — 배정이 그대로 남는데 성공 토스트만 떴다. 서버 계약은
 * undefined=미변경 / null=해제로 이미 갈려 있으므로, 프론트는 해제 의도를 null로 명시해야 한다.
 */
describe('BracketTab — 경기 수정: 팀 해제(TBD) 전송', () => {
  beforeEach(() => {
    bracketFixtures = [
      fixtureRow({ id: 'fx-1', round: 'league_r1', fixtureNumber: 1, homeRegistrationId: 'r1', awayRegistrationId: 'r2' }),
    ];
    updateFixtureMutate.mockReset();
  });

  it("홈 팀만 '미정'으로 되돌리면 homeRegistrationId: null 을 보내고 awayRegistrationId 는 아예 건드리지 않는다", async () => {
    const registrations = [
      confirmedRegistration({ id: 'r1', teamName: '강남FC' }),
      confirmedRegistration({ id: 'r2', teamName: '서초유나이티드' }),
    ];
    renderTab(vi.fn(), registrations);

    // AdminDataTable 은 데스크톱 <table> 과 모바일 카드 스택을 둘 다 렌더하므로 같은 버튼이
    // 여러 번 나온다(다른 describe 블록의 선례와 동일) — 첫 번째만 누른다.
    clickFixtureMenu('A조 · 조별리그 1라운드 1번 경기 더보기', '경기 수정');
    const dialog = await screen.findByRole('dialog', { name: '경기 수정' });

    // 두 팀 다 이미 배정돼 있어 EntityPicker는 칩+'선택 해제' 버튼을 보여준다.
    // JSX 순서상 첫 번째가 홈, 두 번째가 원정.
    const clearButtons = within(dialog).getAllByRole('button', { name: '선택 해제' });
    expect(clearButtons).toHaveLength(2);
    fireEvent.click(clearButtons[0]);

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    });

    expect(updateFixtureMutate).toHaveBeenCalledTimes(1);
    const [payload] = updateFixtureMutate.mock.calls[0] as [Record<string, unknown>, unknown];
    expect(payload).toMatchObject({ fixtureId: 'fx-1', homeRegistrationId: null });
    expect(payload).not.toHaveProperty('awayRegistrationId');
  });

  it('아무것도 바꾸지 않고 저장하면 팀 필드를 아예 보내지 않는다(미변경)', async () => {
    const registrations = [
      confirmedRegistration({ id: 'r1', teamName: '강남FC' }),
      confirmedRegistration({ id: 'r2', teamName: '서초유나이티드' }),
    ];
    renderTab(vi.fn(), registrations);

    clickFixtureMenu('A조 · 조별리그 1라운드 1번 경기 더보기', '경기 수정');
    const dialog = await screen.findByRole('dialog', { name: '경기 수정' });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    });

    expect(updateFixtureMutate).toHaveBeenCalledTimes(1);
    const [payload] = updateFixtureMutate.mock.calls[0] as [Record<string, unknown>, unknown];
    expect(payload).not.toHaveProperty('homeRegistrationId');
    expect(payload).not.toHaveProperty('awayRegistrationId');
  });
});

describe('BracketTab — 경기 수정: 한 팀 한 조', () => {
  const groupWith = (id: string, name: string, phase: V1AdminTournamentBracket['groups'][number]['phase'], sortOrder: number, teams: string[]) => ({
    ...bracket.groups[0], id, name, phase, sortOrder,
    groupTeams: teams.map((registrationId, index) => ({ id: `gt-${registrationId}`, groupId: id, registrationId, teamName: registrationId, sortOrder: index })),
  }) as unknown as typeof bracket.groups[number];
  const registrations = () => ['r1', 'r2', 'r3'].map((id, index) => confirmedRegistration({ id, teamName: ['강남FC', '마포FC', '송파FC'][index] }));
  const openEdit = async () => {
    clickFixtureMenu('A조 · 조별리그 1라운드 1번 경기 더보기', '경기 수정');
    return screen.findByRole('dialog', { name: '경기 수정' });
  };
  const homeOptions = (dialog: HTMLElement) => {
    fireEvent.click(within(dialog).getAllByRole('button', { name: '선택 해제' })[0]);
    fireEvent.change(within(dialog).getByPlaceholderText('홈 팀 검색'), { target: { value: 'FC' } });
    return screen.getAllByRole('option').map((option) => option.textContent ?? '').join();
  };

  beforeEach(() => {
    bracketFixtures = [fixtureRow({ id: 'fx-1', round: 'league_r1', fixtureNumber: 1, homeRegistrationId: 'r1', awayRegistrationId: null })];
  });
  afterEach(() => { bracketGroups = bracket.groups; });

  it('조별 단계 경기의 수정 후보에서 다른 조 팀(마포FC)은 빠지고 이 조 팀·미편성 팀은 남는다', async () => {
    bracketGroups = [groupWith('group-a', 'A조', 'group', 0, ['r1']), groupWith('group-b', 'B조', 'group', 1, ['r2'])];
    renderTab(vi.fn(), registrations());
    const labels = homeOptions(await openEdit());
    expect(labels).toContain('강남FC');
    expect(labels).toContain('송파FC');
    expect(labels).not.toContain('마포FC');
  });

  it('원정 후보도 같은 기준으로 다른 조 팀(마포FC)을 거른다', async () => {
    bracketGroups = [groupWith('group-a', 'A조', 'group', 0, ['r1']), groupWith('group-b', 'B조', 'group', 1, ['r2'])];
    renderTab(vi.fn(), registrations());
    const dialog = await openEdit();
    fireEvent.change(within(dialog).getByPlaceholderText('원정 팀 검색'), { target: { value: 'FC' } });
    const labels = screen.getAllByRole('option').map((option) => option.textContent ?? '').join();
    expect(labels).toContain('송파FC');
    expect(labels).not.toContain('마포FC');
  });

  it('직접 관리하는 팀 자리는 다른 slot에 들어간 팀도 후보로 유지한다', async () => {
    bracketSlots = [makeSlot({ id: 'elsewhere', registrationId: 'r3', teamName: '송파FC' })];
    bracketFixtures = [fixtureRow({ id: 'fx-1', round: 'league_r1', fixtureNumber: 1, homeRegistrationId: 'r1', awayRegistrationId: null })];
    renderTab(vi.fn(), registrations());
    const dialog = await openEdit();
    fireEvent.click(within(dialog).getByRole('button', { name: '선택 해제' }));
    fireEvent.change(within(dialog).getByPlaceholderText('홈 팀 검색'), { target: { value: '송파' } });
    expect(screen.getAllByRole('option').some((option) => option.textContent?.includes('송파FC'))).toBe(true);
  });

  it('slot으로 관리하는 팀 자리는 이미 다른 slot에 배정된 팀을 후보에서 제외한다', async () => {
    bracketSlots = [makeSlot({ id: 'elsewhere', registrationId: 'r3', teamName: '송파FC' })];
    bracketFixtures = [fixtureRow({ id: 'fx-1', round: 'league_r1', fixtureNumber: 1, homeRegistrationId: 'r1', homeSlotId: 'slot-home', awayRegistrationId: null })];
    renderTab(vi.fn(), registrations());
    const dialog = await openEdit();
    fireEvent.click(within(dialog).getByRole('button', { name: '선택 해제' }));
    fireEvent.change(within(dialog).getByPlaceholderText('홈 팀 검색'), { target: { value: '송파' } });
    expect(screen.queryAllByRole('option').some((option) => option.textContent?.includes('송파FC'))).toBe(false);
  });

  it('8강의 부전승 자리에는 조별 ENTRY 팀을 고를 수 있다', async () => {
    bracketGroups = [groupWith('group-a', 'A조', 'group', 0, ['r1', 'r3']), groupWith('r12', '12강', 'round12', 0, []), groupWith('quarter', '8강', 'quarter', 0, [])];
    bracketSlots = [makeSlot({ id: 'bye-home', kind: 'BYE', groupId: 'r12' }), makeSlot({ id: 'stage-r3', kind: 'ENTRY', groupId: 'group-a', registrationId: 'r3' })];
    bracketFixtures = [fixtureRow({ id: 'fx-1', groupId: 'quarter', round: '8강', fixtureNumber: 1, homeRegistrationId: null, homeSlotId: 'bye-home', awayRegistrationId: null })];
    renderTab(vi.fn(), registrations());
    clickFixtureMenu('8강 1번 경기 더보기', '경기 수정');
    const dialog = await screen.findByRole('dialog', { name: '경기 수정' });
    fireEvent.change(within(dialog).getByPlaceholderText('홈 팀 검색'), { target: { value: '송파' } });
    expect(screen.getByRole('option', { name: '송파FC' })).toBeInTheDocument();
  });

  it('반대편에 선택한 팀은 후보에서 빠져 홈·원정에 같은 팀을 고를 수 없다', async () => {
    bracketFixtures = [fixtureRow({ id: 'fx-1', round: 'league_r1', fixtureNumber: 1, homeRegistrationId: 'r1', awayRegistrationId: null })];
    renderTab(vi.fn(), registrations());
    const dialog = await openEdit();
    const awayPicker = within(dialog).getByPlaceholderText('원정 팀 검색');
    fireEvent.click(awayPicker);
    fireEvent.change(awayPicker, { target: { value: '강남FC' } });
    await waitFor(() => expect(screen.queryByRole('option', { name: '강남FC' })).not.toBeInTheDocument());
  });

  it('이미 고른 팀이 다른 조 편성이어도 선택값으로 그대로 보인다', async () => {
    bracketGroups = [groupWith('group-a', 'A조', 'group', 0, ['r1']), groupWith('group-b', 'B조', 'group', 1, ['r2'])];
    bracketFixtures = [fixtureRow({ id: 'fx-1', round: 'league_r1', fixtureNumber: 1, homeRegistrationId: 'r2', awayRegistrationId: null })];
    renderTab(vi.fn(), registrations());
    const dialog = await openEdit();
    expect(within(dialog).getByText('마포FC')).toBeInTheDocument();
  });

  it('대조군 — 마포FC 가 결선 단계 조에만 있으면 보인다', async () => {
    bracketGroups = [groupWith('group-a', 'A조', 'group', 0, ['r1']), groupWith('semi-1', '4강', 'semi', 1, ['r2'])];
    renderTab(vi.fn(), registrations());
    expect(homeOptions(await openEdit())).toContain('마포FC');
  });
});

describe('BracketTab — 경기 수정: 시작된 경기의 팀 교체', () => {
  const registrations = () => [
    confirmedRegistration({ id: 'r1', teamName: '강남FC' }),
    confirmedRegistration({ id: 'r2', teamName: '서초유나이티드' }),
  ];
  const openEdit = async () => {
    clickFixtureMenu('A조 · 조별리그 1라운드 1번 경기 더보기', '경기 수정');
    return screen.findByRole('dialog', { name: '경기 수정' });
  };
  const gameOf = (state: V1AdminBracketFixtureGame['state'], revisionState: 'SUBMITTED' | 'OFFICIAL' | null) =>
    makeGame({
      state,
      hasLiveRecords: true,
      hasOfficialResult: revisionState === 'OFFICIAL',
      latestRevision: revisionState === null ? null : { id: 'rev-1', state: revisionState, score: { home: 1, away: 0 }, entryMethod: 'console' },
    });

  beforeEach(() => {
    updateFixtureMutate.mockReset();
  });

  it('진행 중인 경기의 팀을 바꾸면 확인 창에서 사유를 받은 뒤에만 teamChangeReason 과 함께 보낸다', async () => {
    bracketFixtures = [fixtureRow({ id: 'fx-1', game: gameOf('LIVE', null) })];
    renderTab(vi.fn(), registrations());
    const dialog = await openEdit();
    fireEvent.click(within(dialog).getAllByRole('button', { name: '선택 해제' })[0]);
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));

    const confirmDialog = await screen.findByRole('dialog', { name: '시작된 경기의 팀을 바꿀까요?' });
    expect(confirmDialog).toHaveTextContent('강남FC 쪽 명단과 기록');
    expect(updateFixtureMutate).not.toHaveBeenCalled();
    fireEvent.change(within(confirmDialog).getByLabelText('바꾸는 이유'), { target: { value: '참가 팀 사정' } });
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole('button', { name: '팀 바꾸기' }));
      await Promise.resolve();
    });

    expect(updateFixtureMutate).toHaveBeenCalledTimes(1);
    expect(updateFixtureMutate.mock.calls[0][0]).toMatchObject({ fixtureId: 'fx-1', homeRegistrationId: null, teamChangeReason: '참가 팀 사정' });
  });

  it('확인 창에서 취소하면 요청을 보내지 않는다', async () => {
    bracketFixtures = [fixtureRow({ id: 'fx-1', game: gameOf('LIVE', null) })];
    renderTab(vi.fn(), registrations());
    const dialog = await openEdit();
    fireEvent.click(within(dialog).getAllByRole('button', { name: '선택 해제' })[0]);
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    const confirmDialog = await screen.findByRole('dialog', { name: '시작된 경기의 팀을 바꿀까요?' });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '취소' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: '시작된 경기의 팀을 바꿀까요?' })).not.toBeInTheDocument());
    expect(updateFixtureMutate).not.toHaveBeenCalled();
  });

  it('시작된 경기여도 팀을 안 바꾸고 장소만 저장하면 확인 창 없이 바로 보낸다', async () => {
    bracketFixtures = [fixtureRow({ id: 'fx-1', game: gameOf('LIVE', null) })];
    renderTab(vi.fn(), registrations());
    const dialog = await openEdit();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    });
    expect(updateFixtureMutate).toHaveBeenCalledTimes(1);
    expect(updateFixtureMutate.mock.calls[0][0]).not.toHaveProperty('teamChangeReason');
  });

  it('공식 결과가 있으면 팀 선택이 잠기고 안내를 보여 준다', async () => {
    bracketFixtures = [fixtureRow({ id: 'fx-1', game: gameOf('ENDED', 'OFFICIAL') })];
    renderTab(vi.fn(), registrations());
    const dialog = await openEdit();
    expect(within(dialog).getByText('공식 결과가 확정된 경기는 팀을 바꿀 수 없어요. 결과를 먼저 무효로 돌려 주세요.')).toBeInTheDocument();
    for (const clear of within(dialog).queryAllByRole('button', { name: '선택 해제' })) expect(clear).toBeDisabled();
  });

  it('시작된 혼합 경기에서는 slot 쪽만 잠그고 직접 배정 쪽은 reason과 함께 PATCH한다', async () => {
    bracketSlots = [makeSlot({ id: 'slot-home', registrationId: 'r1', teamName: '강남FC' })];
    bracketFixtures = [fixtureRow({ id: 'fx-1', homeSlotId: 'slot-home', awaySlotId: null, game: gameOf('LIVE', null) })];
    renderTab(vi.fn(), registrations());
    const dialog = await openEdit();
    const clearButtons = within(dialog).getAllByRole('button', { name: '선택 해제' });
    expect(clearButtons).toHaveLength(2);
    expect(clearButtons[0]).toBeDisabled();
    expect(clearButtons[1]).toBeEnabled();
    fireEvent.click(clearButtons[1]);
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    const reasonDialog = await screen.findByRole('dialog', { name: '시작된 경기의 팀을 바꿀까요?' });
    fireEvent.change(within(reasonDialog).getByLabelText('바꾸는 이유'), { target: { value: '참가 팀 사정' } });
    fireEvent.click(within(reasonDialog).getByRole('button', { name: '팀 바꾸기' }));
    await waitFor(() => expect(updateFixtureMutate).toHaveBeenCalledWith(
      expect.objectContaining({ fixtureId: 'fx-1', awayRegistrationId: null, teamChangeReason: '참가 팀 사정' }),
      expect.any(Object),
    ));
    expect(assignSlotAsync).not.toHaveBeenCalled();
  });

  it('제출만 된 결과는 서버가 교체 때 폐기하므로 시작된 경기처럼 팀을 바꿀 수 있다', async () => {
    bracketFixtures = [fixtureRow({ id: 'fx-1', game: gameOf('ENDED', 'SUBMITTED') })];
    renderTab(vi.fn(), registrations());
    const dialog = await openEdit();
    expect(within(dialog).getByText('시작된 경기예요. 팀을 바꾸면 그 팀의 명단과 기록이 지워져요.')).toBeInTheDocument();
    const clears = within(dialog).queryAllByRole('button', { name: '선택 해제' });
    expect(clears.length).toBeGreaterThan(0);
    for (const clear of clears) expect(clear).toBeEnabled();
  });
});

/**
 * 경기 수정 모달 — 킥오프 시각 KST 왕복 계약.
 *
 * 고치기 전 흐름: datetime-local 입력값(오프셋 없는 KST 벽시계 문자열)을
 * `new Date(value).toISOString()`로 바로 변환해 **브라우저 로컬 타임존**으로 해석했다 —
 * KST가 아닌 기기(해외 출장 중인 운영자 등)에서 저장하면 값을 안 건드려도 킥오프가
 * 밀렸다. 이 스위트는 일부러 KST가 아닌 TZ를 실행 환경으로 강제해 그 회귀를 잠근다.
 */
describe('BracketTab — 경기 수정: 킥오프 시각 KST 왕복', () => {
  const originalTz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/New_York'; // KST와 무관한 타임존을 실행 환경으로 강제
  });
  afterAll(() => {
    process.env.TZ = originalTz;
  });
  beforeEach(() => {
    bracketFixtures = [
      fixtureRow({ id: 'fx-1', round: 'league_r1', fixtureNumber: 1, homeRegistrationId: 'r1', awayRegistrationId: 'r2' }),
    ];
    updateFixtureMutate.mockReset();
  });

  it('datetime-local 입력값을 KST 오프셋(+09:00)으로 고정해 ISO로 보낸다 — 실행 환경 타임존이 밀지 않는다', async () => {
    const registrations = [
      confirmedRegistration({ id: 'r1', teamName: '강남FC' }),
      confirmedRegistration({ id: 'r2', teamName: '서초유나이티드' }),
    ];
    renderTab(vi.fn(), registrations);

    clickFixtureMenu('A조 · 조별리그 1라운드 1번 경기 더보기', '경기 수정');
    const dialog = await screen.findByRole('dialog', { name: '경기 수정' });

    const scheduledInput = within(dialog).getByLabelText('경기 일시');
    fireEvent.change(scheduledInput, { target: { value: '2026-08-30T22:00' } });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    });

    expect(updateFixtureMutate).toHaveBeenCalledTimes(1);
    const [payload] = updateFixtureMutate.mock.calls[0] as [Record<string, unknown>, unknown];
    // America/New_York 로컬로 잘못 해석하면 2026-08-31T02:00:00.000Z 가 나온다.
    expect(payload.scheduledAt).toBe('2026-08-30T13:00:00.000Z');
  });
});


describe('BracketTab — 12강·8강 토너먼트 자동 생성', () => {
  beforeEach(() => {
    bracketFixtures = [];
    bracketGroups = bracket.groups;
    createFixtureMutate.mockReset();
    v1Post.mockReset();
    vi.clearAllMocks();
    createFixtureMutate.mockImplementation((payload: Partial<V1AdminBracketFixture>, options: { onSuccess: () => void }) => {
      bracketFixtures.push(fixtureRow({
        ...payload,
        id: `created-${payload.fixtureNumber}`,
        homeTeamName: `팀 ${payload.homeRegistrationId}`,
        awayTeamName: `팀 ${payload.awayRegistrationId}`,
      }));
      options.onSuccess();
    });
  });

  afterEach(() => {
    bracketGroups = bracket.groups;
    bracketFixtures = [];
    createFixtureMutate.mockReset();
  });

  function setKnockoutGroup(phase: 'round16' | 'round12' | 'quarter', byes = 0) {
    const count = phase === 'round16' ? 16 : phase === 'round12' ? 12 : 8;
    bracketGroups = [{
      ...bracket.groups[0],
      id: 'knockout',
      name: phase === 'round16' ? '16강' : phase === 'round12' ? '12강' : '8강',
      phase,
      advanceCount: null,
      groupTeams: Array.from({ length: count }, (_, index) => ({
        id: `gt-${index + 1}`,
        groupId: 'knockout',
        registrationId: `r${index + 1}`,
        teamName: `팀 ${index + 1}`,
        sortOrder: index,
        isBye: index < byes,
        createdAt: '2026-10-05T00:00:00.000Z',
      })),
    }];
  }

  const ROUND_META = {
    round16: { label: '16강', fixtures: 8, participants: 16, byes: 0 },
    round12: { label: '12강', fixtures: 4, participants: 8, byes: 4 },
    quarter: { label: '8강', fixtures: 4, participants: 8, byes: 0 },
  } as const;

  it.each(['round16', 'round12', 'quarter'] as const)('%s 조는 리그 회전수 모달 없이 일반 경기만 생성해 화면에 표시한다', async (phase) => {
    const meta = ROUND_META[phase];
    setKnockoutGroup(phase, meta.byes);
    const showToast = renderTab();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '대진 자동 생성' }));
    });

    expect(screen.queryByRole('dialog', { name: '조별리그 대진 자동 생성' })).not.toBeInTheDocument();
    expect(showToast).toHaveBeenCalledWith(`${meta.label} 경기 일정 ${meta.fixtures}개를 자동으로 만들었어요.`, 'success');
    expect(bracketFixtures).toHaveLength(meta.fixtures);
    expect(bracketFixtures.every((fixture) => fixture.groupId === 'knockout' && fixture.round === meta.label)).toBe(true);
    const participants = bracketFixtures.flatMap((fixture) => [fixture.homeRegistrationId, fixture.awayRegistrationId]);
    expect(new Set(participants).size).toBe(meta.participants);
    expect([...participants].sort()).toEqual(bracketGroups[0].groupTeams.filter((team) => !team.isBye).map((team) => team.registrationId).sort());
    expect(bracketGroups[0].groupTeams.filter((team) => team.isBye)).toHaveLength(meta.byes);
    expect(screen.getByText(new RegExp(`대진 ${meta.fixtures}경기`))).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: `${meta.label} ${meta.fixtures}번 경기 더보기` }).length).toBeGreaterThan(0);
    expect(v1Post).not.toHaveBeenCalled();
  });

  it('12팀이 있어도 부전승 4팀을 지정하지 않으면 이유를 표시하고 경기를 생성하지 않는다', async () => {
    setKnockoutGroup('round12');
    const showToast = renderTab();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '대진 자동 생성' }));
    });
    expect(showToast).toHaveBeenCalledWith('12팀을 배정하고 부전승 4팀을 지정해 주세요. 나머지 8팀의 4경기를 만들어요.', 'error');
    expect(screen.queryByRole('dialog', { name: '조별리그 대진 자동 생성' })).not.toBeInTheDocument();
    expect(bracketFixtures).toHaveLength(0);
    expect(createFixtureMutate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '대진 자동 생성' })).toBeEnabled();
  });

  it('수동 결선에 배정된 경기까지 있으면 자동 재생성을 표시하지 않는다', () => {
    setKnockoutGroup('quarter');
    bracketFixtures = [fixtureRow({
      groupId: 'knockout',
      round: '8강',
      homeRegistrationId: 'r1',
      awayRegistrationId: 'r2',
    })];
    renderTab();

    fireEvent.click(screen.getByRole('button', { name: /8강.*8팀 배정됨.*대진 1경기/ }));
    expect(screen.queryByRole('button', { name: '대진 자동 생성' })).not.toBeInTheDocument();
    expect(createFixtureMutate).not.toHaveBeenCalled();
  });
});

describe('BracketTab — 팀 배정 전 대진 자동 생성 안내', () => {
  beforeEach(() => {
    bracketFixtures = [];
    v1Post.mockReset();
    vi.clearAllMocks();
  });
  afterEach(() => {
    bracketGroups = bracket.groups;
  });

  const HINT = '조에 팀을 2팀 이상 배정하면 대진을 자동으로 만들 수 있어요.';

  function groupWithTeams(count: number) {
    bracketGroups = [{
      ...bracket.groups[0],
      groupTeams: Array.from({ length: count }, (_, index) => ({
        id: `gt-${index + 1}`,
        groupId: 'group-a',
        registrationId: `r${index + 1}`,
        teamName: `팀 ${index + 1}`,
        sortOrder: index,
      })),
    }] as typeof bracket.groups;
  }

  it.each([0, 1])('팀이 %i팀이면 눌러 보기 전에 이유가 화면에 남아 있고, 눌러도 모달 없이 알려준다', (count) => {
    groupWithTeams(count);
    const showToast = renderTab();

    const button = screen.getByRole('button', { name: '대진 자동 생성' });
    expect(screen.getByText(HINT)).toBeInTheDocument();
    expect(button).toHaveAccessibleDescription(HINT);

    fireEvent.click(button);
    expect(showToast).toHaveBeenCalledWith('조에 팀이 2개 이상 있어야 자동 생성할 수 있어요.', 'error');
    expect(screen.queryByRole('dialog', { name: '조별리그 대진 자동 생성' })).not.toBeInTheDocument();
  });

  it('대조군 — 팀이 2팀 이상이면 안내 없이 회전 수 모달이 열린다', () => {
    groupWithTeams(2);
    renderTab();

    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '대진 자동 생성' }));
    expect(screen.getByRole('dialog', { name: '조별리그 대진 자동 생성' })).toBeInTheDocument();
  });
});

describe('BracketTab — 공통 경기 정보', () => {
  beforeEach(() => { bracketGroups = bracket.groups; bracketSlots = []; bracketFixtures = [fixtureRow({ scheduledAt: '2026-10-25T05:00:00.000Z', fieldId: 'field-a', venue: 'A구장', homeDisplayLabel: '준결승 A 승자' })]; updateFixtureMutate.mockReset(); });
  it('기존 시각·구장·문구를 채우고 시각과 문구를 명시적으로 비운다', async () => {
    renderTab();
    clickFixtureMenu('A조 · 조별리그 1라운드 1번 경기 더보기', '경기 수정');
    const dialog = await screen.findByRole('dialog', { name: '경기 수정' });
    expect(within(dialog).getByLabelText('경기 일시')).toHaveValue('2026-10-25T14:00');
    expect(within(dialog).getByLabelText('등록된 구장')).toHaveValue('field-a');
    expect(within(dialog).getByLabelText('홈 표시 문구')).toHaveValue('준결승 A 승자');
    fireEvent.click(within(dialog).getByRole('button', { name: '시각 비우기' }));
    fireEvent.change(within(dialog).getByLabelText('홈 표시 문구'), { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    expect(updateFixtureMutate.mock.calls[0][0]).toEqual({ fixtureId: 'fx-1', scheduledAt: null, homeDisplayLabel: null });
  });
});

describe('BracketTab — 직접입력생성회귀', () => {
  // serializeCanonicalFixture의 실제 요약 응답. game/result/slot/name/표시 문구는 없다.
  function createResponse(created: V1AdminBracketFixture): V1CreateFixtureResponse {
    return {
      id: created.id, tournamentId: created.tournamentId, groupId: created.groupId,
      round: created.round, fixtureNumber: created.fixtureNumber, legNumber: 1,
      parentFixtureId: null, homeRegistrationId: created.homeRegistrationId, awayRegistrationId: created.awayRegistrationId,
      scheduledAt: null, venue: null, place: null, fieldId: null, status: 'scheduled',
      createdAt: created.createdAt, updatedAt: created.updatedAt,
    };
  }
  beforeEach(() => {
    bracketGroups = bracket.groups;
    bracketFixtures = [];
    bracketSlots = [];
    createFixtureMutate.mockReset();
    createdFixtureReadError = null;
    createdFixtureMissing = false;
  });

  it('상세 game이 없는 생성 응답을 받은 뒤 최신 목록 정보로 수정창을 연다', async () => {
    const created = fixtureRow({ id: 'new-fixture', round: '조별 1라운드', fieldId: 'field-a', homeDisplayLabel: '재조회한 홈 문구', homeRegistrationId: null, awayRegistrationId: null, game: makeGame({ state: 'SCHEDULED' }) });
    const response = createResponse(created);
    createFixtureMutate.mockImplementation((_body, options) => {
      bracketFixtures = [created];
      options.onSuccess(response);
    });
    renderTab();
    fireEvent.click(within(document.getElementById('bracket-group-group-a-body')!).getByRole('button', { name: /직접 입력/ }));
    fireEvent.change(screen.getByLabelText('라운드'), { target: { value: '조별 1라운드' } });
    fireEvent.click(screen.getByRole('button', { name: '경기 일정 추가' }));
    const dialog = await screen.findByRole('dialog', { name: '경기 수정' });
    expect(within(dialog).getByLabelText('대진 번호')).toHaveValue(1);
    expect(within(dialog).getByLabelText('등록된 구장')).toHaveValue('field-a');
    expect(within(dialog).getByLabelText('홈 표시 문구')).toHaveValue('재조회한 홈 문구');
    expect(screen.queryByText('화면을 다시 불러올 수 없어요')).toBeNull();
  });

  it.each(['error', 'missing'] as const)('생성 후 상세 조회 %s는 화면을 깨뜨리거나 생성 요청을 반복하지 않는다', async (mode) => {
    if (mode === 'error') createdFixtureReadError = new Error('상세 조회 실패');
    else createdFixtureMissing = true;
    createFixtureMutate.mockImplementation((_body, options) => {
      options.onSuccess(createResponse(fixtureRow({ id: 'created-without-detail' })));
    });
    const toast = renderTab();
    fireEvent.click(within(document.getElementById('bracket-group-group-a-body')!).getByRole('button', { name: /직접 입력/ }));
    fireEvent.change(screen.getByLabelText('라운드'), { target: { value: '조별 1라운드' } });
    fireEvent.click(screen.getByRole('button', { name: '경기 일정 추가' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('경기는 생성됐지만 수정 정보를 불러오지 못했어요.'), 'error'));
    expect(createFixtureMutate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: '경기 수정' })).toBeNull();
    createdFixtureReadError = null;
    createdFixtureMissing = false;
  });
});

describe('BracketTab — 도구 줄로 옮겨 간 일', () => {
  afterEach(() => {
    bracketGroups = bracket.groups;
    bracketFixtures = [];
    bracketSlots = [];
  });

  it('목록 위에 공개 카드와 「지금 전체 공개」가 없다(공개는 도구 줄의 「대진 공개」 한 곳)', () => {
    bracketFixtures = [fixtureRow({ id: 'f1', fixtureNumber: 1 })];
    renderTab();
    expect(screen.queryByText('대진표 전체 공개')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /전체 공개|공개 취소|예약/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('공개 예약 시각')).not.toBeInTheDocument();
  });

  it('목록에는 「전체 대진 만들기」·「결선 진출팀 배정」·「조별 빈 자리 무작위 배정」 버튼이 없다(도구 줄 메뉴로 옮겼다)', () => {
    bracketFixtures = [fixtureRow({ id: 'f1', fixtureNumber: 1 })];
    renderTab(vi.fn(), [], false);
    for (const name of ['전체 대진 만들기', '결선 진출팀 배정', '조별 빈 자리 무작위 배정']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('경기 일정 전체보기 표는 unscheduledOnly 일 때만 시간 미정 경기만 남긴다', () => {
    bracketFixtures = [
      fixtureRow({ id: 'timed', fixtureNumber: 1, scheduledAt: '2026-10-25T05:00:00.000Z' }),
      fixtureRow({ id: 'open', fixtureNumber: 2, scheduledAt: null }),
    ];
    renderTab(vi.fn(), [], true);
    const section = screen.getByRole('heading', { name: '경기 일정 전체보기' }).parentElement!;
    expect(within(section).getByText('시간 미정 1경기만 보고 있어요.')).toBeInTheDocument();
    expect(within(section).getAllByRole('button', { name: /2번 경기 더보기$/ }).length).toBeGreaterThan(0);
    expect(within(section).queryAllByRole('button', { name: /1번 경기 더보기$/ })).toHaveLength(0);
    cleanup();
    renderTab(vi.fn(), [], false);
    expect(screen.getAllByRole('button', { name: /1번 경기 더보기$/ }).length).toBeGreaterThan(0);
  });

  it('unscheduledOnly 이고 시간 미정 경기가 없으면 그렇다고 알린다', () => {
    bracketFixtures = [fixtureRow({ id: 'timed', fixtureNumber: 1, scheduledAt: '2026-10-25T05:00:00.000Z' })];
    renderTab(vi.fn(), [], true);
    const section = screen.getByRole('heading', { name: '경기 일정 전체보기' }).parentElement!;
    expect(within(section).getByText('시간 미정 경기가 없어요.')).toBeInTheDocument();
    expect(within(section).queryByText('시간 미정 1경기만 보고 있어요.')).not.toBeInTheDocument();
  });

  it('표 머리와 수정창은 「원정」·「구장」을 쓴다(어웨이·경기장은 어디에도 없다)', async () => {
    bracketFixtures = [fixtureRow({ id: 'f1', fixtureNumber: 1, venue: 'A구장' })];
    renderTab();
    expect(screen.getAllByText('원정').length).toBeGreaterThan(0);
    expect(screen.getAllByText('시각 · 구장').length).toBeGreaterThan(0);
    clickFixtureMenu('A조 · 조별리그 1라운드 1번 경기 더보기', '경기 수정');
    const dialog = await screen.findByRole('dialog', { name: '경기 수정' });
    expect(within(dialog).getByLabelText('원정 팀')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('원정 표시 문구')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/어웨이|경기장/);
  });
});

describe('BracketTab — 홈 ↔ 원정 바꾸기', () => {
  beforeEach(() => {
    bracketGroups = bracket.groups;
    bracketSlots = [];
    swapSidesMutate.mockReset();
  });

  it('시작 전 경기의 수정 창에서 홈 ↔ 원정 바꾸기를 누르면 swap-sides 변이를 부른다', async () => {
    bracketFixtures = [fixtureRow({ id: 'fx-swap', fixtureNumber: 1, game: makeGame({ state: 'SCHEDULED' }) })];
    const toast = renderTab();
    clickFixtureMenu('A조 · 조별리그 1라운드 1번 경기 더보기', '경기 수정');
    const dialog = await screen.findByRole('dialog', { name: '경기 수정' });
    const swapBtn = within(dialog).getByRole('button', { name: '홈 ↔ 원정 바꾸기' });
    expect(swapBtn).toBeEnabled();
    fireEvent.click(swapBtn);
    expect(swapSidesMutate).toHaveBeenCalledWith('fx-swap', expect.any(Object));
    swapSidesMutate.mock.calls[0][1].onSuccess();
    expect(toast).toHaveBeenCalledWith('홈과 원정을 바꿨어요.', 'success');
  });

  it('staged(단계 관리) 경기여도 시작 전이면 홈 ↔ 원정 바꾸기가 열려 있고, 시작·공식 확정 경기는 비활성이다', async () => {
    bracketGroups = [{ ...bracket.groups[0], bracketTrack: 'stage:pool-1' }];
    bracketFixtures = [
      fixtureRow({ id: 'fx-staged', fixtureNumber: 1, game: makeGame({ state: 'SCHEDULED' }) }),
      fixtureRow({ id: 'fx-live', fixtureNumber: 2, game: makeGame({ state: 'LIVE' }) }),
    ];
    renderTab();
    clickFixtureMenu('A조 · 조별리그 1라운드 1번 경기 더보기', '경기 수정');
    const stagedDialog = await screen.findByRole('dialog', { name: '경기 수정' });
    expect(within(stagedDialog).getByRole('button', { name: '홈 ↔ 원정 바꾸기' })).toBeEnabled();
    fireEvent.click(within(stagedDialog).getByRole('button', { name: '취소' }));

    clickFixtureMenu('A조 · 조별리그 1라운드 2번 경기 더보기', '경기 수정');
    const liveDialog = await screen.findByRole('dialog', { name: '경기 수정' });
    expect(within(liveDialog).getByRole('button', { name: '홈 ↔ 원정 바꾸기' })).toBeDisabled();
  });
});
