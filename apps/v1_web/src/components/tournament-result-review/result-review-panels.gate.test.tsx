import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import type { GameResultRevision, GameResultRevisionState, TournamentGameDetail } from '@/hooks/use-tournament-result-review';
import { GameResultCorrectionPanel } from './game-result-correction-panel';
import { GameResultReviewPanel } from './game-result-review-panel';

/**
 * 결과 확정·고치기·무효화는 일반 계정(대회 감독관·운영자)이 누르는 `/games/:id/...` 쓰기라 활동 정보·휴대폰 인증 게이트에 막힐 수 있다.
 * 막히면 안내 창이 따로 뜨므로 패널 안 오류 자리에는 같은 뜻을 또 싣지 않는다. 실제 훅과 api-client 를 MSW 위에서 태운다.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

const GAME_URL = '*/api/v1/games/game-1';
const REVISION_URL = `${GAME_URL}/result-revisions/rev-1`;
const SERVER_BUSY = '서버가 바빠서 처리하지 못했어요.';

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요' },
] as const;

function game(overrides: Partial<TournamentGameDetail> = {}): TournamentGameDetail {
  return {
    id: 'game-1',
    sourceType: 'TOURNAMENT_FIXTURE',
    state: 'ENDED',
    version: 4,
    lastSequence: 10,
    competitionConfigVersionId: 'config-1',
    currentOfficialRevisionId: null,
    sides: [
      { id: 'side-home', gameId: 'game-1', sideKey: 'HOME', teamId: 'team-home', displayNameSnapshot: '홈팀' },
      { id: 'side-away', gameId: 'game-1', sideKey: 'AWAY', teamId: 'team-away', displayNameSnapshot: '원정팀' },
    ],
    periods: [{ number: 1 }, { number: 2 }],
    actorRole: 'platform_ops',
    isKnockoutFixture: false,
    ...overrides,
  };
}

function revision(id: string, state: GameResultRevisionState, overrides: Partial<GameResultRevision> = {}): GameResultRevision {
  return {
    id,
    gameId: 'game-1',
    revision: id === 'rev-1' ? 1 : 2,
    state,
    score: { home: 1, away: 0 },
    goalEvents: [{ id: 'goal-0', sideId: 'side-home', participantId: 'participant-aaaaaa111111', ownGoal: false }],
    eventsHash: 'hash-1',
    missingScorer: false,
    mvpParticipantId: null,
    reason: null,
    outcomeReason: 'NORMAL',
    outcomeNote: null,
    createdByActorType: 'SYSTEM',
    createdByUserId: null,
    createdByName: null,
    officializedByName: null,
    createdBySystemActor: 'GAME_END_DERIVER',
    supersedesId: null,
    submittedAt: '2026-11-30T01:00:00.000Z',
    officialAt: state === 'OFFICIAL' ? '2026-11-30T02:00:00.000Z' : null,
    createdAt: '2026-11-30T01:00:00.000Z',
    updatedAt: '2026-11-30T01:00:00.000Z',
    resultParticipants: [
      {
        id: 'rp-1',
        resultRevisionId: id,
        participantId: 'participant-aaaaaa111111',
        sideId: 'side-home',
        started: true,
        minutesPlayed: 90,
        goals: 1,
        assists: 1,
        fouls: 0,
        cards: { yellow: 0, red: 0 },
        goalkeeper: false,
      },
    ],
    ...overrides,
  };
}

const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-11-30T01:00:00Z' });
const reject = (statusCode: number, code: string, message: string, details: unknown = null) =>
  HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: '2026-11-30T01:00:00Z' }, { status: statusCode });

let server: ReturnType<typeof setupServer>;

/** 읽기 응답은 고정하고, 확정·고치기·무효화 POST 하나만 `respond` 가 정한다. */
function start(game_: TournamentGameDetail, revisions: GameResultRevision[], postUrl: string, respond: () => Response) {
  server = setupServer(
    http.get(GAME_URL, () => ok(game_)),
    http.get(`${GAME_URL}/result-revisions`, () => ok(revisions)),
    http.get(`${GAME_URL}/lineups`, () => ok([])),
    http.get(`${GAME_URL}/events`, () => ok({ events: [], lastSequence: 0, gap: null })),
    http.post(postUrl, respond),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

function renderPanel(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      {ui}
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

/** 안내 창이 떴고, 패널 안에는 오류 문구도 「다시 시도해 주세요」 배너도 없다. */
async function expectOnlyGateModal(gate: (typeof GATES)[number]) {
  expect(await screen.findByRole('dialog', { name: gate.modalTitle })).toBeInTheDocument();
  expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
  expect(screen.queryByText(/다시 시도해 주세요/)).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
}

async function confirmInDialog(title: string) {
  const dialog = await screen.findByRole('dialog', { name: title });
  await userEvent.click(within(dialog).getByRole('button', { name: '결과 확정' }));
}

const SUBMITTED = () => [revision('rev-1', 'SUBMITTED')];
const OFFICIAL = () => [revision('rev-1', 'OFFICIAL')];

describe('결과 검토 패널 — 확정이 막힐 때', () => {
  it.each(GATES)('$code: 확정 카드에 오류 배너 없이 안내 창만 뜬다', async (gate) => {
    start(game(), SUBMITTED(), `${REVISION_URL}/officialize`, () => reject(403, gate.code, gate.message, gate.details));
    renderPanel(<GameResultReviewPanel gameId="game-1" />);

    await userEvent.click(await screen.findByRole('button', { name: /결과 확정$/ }));
    await confirmInDialog('결과를 확정할까요?');

    await expectOnlyGateModal(gate);
    expect(screen.getByRole('button', { name: /결과 확정$/ })).toBeEnabled();
  });

  it('서버 오류는 확정 카드에 그대로 알린다', async () => {
    start(game(), SUBMITTED(), `${REVISION_URL}/officialize`, () => reject(500, 'INTERNAL_ERROR', SERVER_BUSY));
    renderPanel(<GameResultReviewPanel gameId="game-1" />);

    await userEvent.click(await screen.findByRole('button', { name: /결과 확정$/ }));
    await confirmInDialog('결과를 확정할까요?');

    expect(await screen.findByText(`${SERVER_BUSY} 다시 시도해 주세요.`)).toBeInTheDocument();
  });

  it.each(GATES)('$code: 콘솔 확정 카드에도 오류 배너 없이 안내 창만 뜬다', async (gate) => {
    start(game(), SUBMITTED(), `${REVISION_URL}/officialize`, () => reject(403, gate.code, gate.message, gate.details));
    renderPanel(<GameResultReviewPanel gameId="game-1" variant="console" />);

    await userEvent.click(await screen.findByRole('button', { name: '1 : 0 결과 확정' }));
    await confirmInDialog('결과를 확정할까요?');

    await expectOnlyGateModal(gate);
    expect(screen.getByRole('button', { name: '1 : 0 결과 확정' })).toBeEnabled();
  });

  it('서버 오류는 콘솔 확정 카드에 그대로 알린다', async () => {
    start(game(), SUBMITTED(), `${REVISION_URL}/officialize`, () => reject(500, 'INTERNAL_ERROR', SERVER_BUSY));
    renderPanel(<GameResultReviewPanel gameId="game-1" variant="console" />);

    await userEvent.click(await screen.findByRole('button', { name: '1 : 0 결과 확정' }));
    await confirmInDialog('결과를 확정할까요?');

    expect(await screen.findByText(`${SERVER_BUSY} 다시 시도해 주세요.`)).toBeInTheDocument();
  });
});

describe('결과 검토 패널 — 고쳐서 다시 제출이 막힐 때', () => {
  async function submitResubmission() {
    await userEvent.click(await screen.findByRole('button', { name: '결과 고치기' }));
    const dialog = await screen.findByRole('dialog', { name: '결과를 다시 제출할까요?' });
    await userEvent.type(within(dialog).getByLabelText('재제출 사유'), '득점자 정정 반영');
    await userEvent.click(within(dialog).getByRole('button', { name: '다시 제출' }));
    return dialog;
  }

  it.each(GATES)('$code: 폼에는 오류 없이 안내 창만 뜨고 폼은 그대로 열려 있다', async (gate) => {
    start(game(), SUBMITTED(), `${REVISION_URL}/supersede-and-submit`, () => reject(403, gate.code, gate.message, gate.details));
    renderPanel(<GameResultReviewPanel gameId="game-1" />);

    const dialog = await submitResubmission();

    await expectOnlyGateModal(gate);
    expect(dialog).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '다시 제출' })).toBeEnabled());
  });

  it('서버 오류는 폼 안에 그대로 알린다', async () => {
    start(game(), SUBMITTED(), `${REVISION_URL}/supersede-and-submit`, () => reject(500, 'INTERNAL_ERROR', SERVER_BUSY));
    renderPanel(<GameResultReviewPanel gameId="game-1" />);

    const dialog = await submitResubmission();

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(SERVER_BUSY);
  });
});

describe('결과 고치기 패널 — 고친 결과 확정이 막힐 때', () => {
  const withDraft = () => [revision('rev-1', 'OFFICIAL'), revision('rev-2', 'DRAFT', { supersedesId: 'rev-1', reason: '득점 누락 정정' })];
  const officialGame = () => game({ currentOfficialRevisionId: 'rev-1' });
  const DRAFT_URL = `${GAME_URL}/result-revisions/rev-2`;

  it.each(GATES)('$code: 카드에 오류 배너 없이 안내 창만 뜬다', async (gate) => {
    start(officialGame(), withDraft(), `${DRAFT_URL}/officialize`, () => reject(403, gate.code, gate.message, gate.details));
    renderPanel(<GameResultCorrectionPanel gameId="game-1" />);

    await userEvent.click(await screen.findByRole('button', { name: /결과 확정$/ }));
    await confirmInDialog('고친 결과를 확정할까요?');

    await expectOnlyGateModal(gate);
    expect(screen.getByRole('button', { name: /결과 확정$/ })).toBeEnabled();
  });

  it('서버 오류는 카드에 그대로 알린다', async () => {
    start(officialGame(), withDraft(), `${DRAFT_URL}/officialize`, () => reject(500, 'INTERNAL_ERROR', SERVER_BUSY));
    renderPanel(<GameResultCorrectionPanel gameId="game-1" />);

    await userEvent.click(await screen.findByRole('button', { name: /결과 확정$/ }));
    await confirmInDialog('고친 결과를 확정할까요?');

    expect(await screen.findByText(`${SERVER_BUSY} 다시 시도해 주세요.`)).toBeInTheDocument();
  });
});

describe('결과 고치기 패널 — 고친 내용 저장이 막힐 때', () => {
  async function submitCorrection() {
    await userEvent.click(await screen.findByRole('button', { name: '결과 고치기' }));
    const dialog = await screen.findByRole('dialog', { name: /결과/ });
    await userEvent.click(within(dialog).getByRole('button', { name: '득점 추가' }));
    await userEvent.type(within(dialog).getByLabelText('고친 이유'), '득점 누락 정정');
    await userEvent.click(within(dialog).getByRole('button', { name: '고친 내용 저장' }));
    return dialog;
  }

  it.each(GATES)('$code: 폼에는 오류 없이 안내 창만 뜨고 폼은 그대로 열려 있다', async (gate) => {
    start(game({ currentOfficialRevisionId: 'rev-1' }), OFFICIAL(), `${GAME_URL}/corrections`, () => reject(403, gate.code, gate.message, gate.details));
    renderPanel(<GameResultCorrectionPanel gameId="game-1" />);

    const dialog = await submitCorrection();

    await expectOnlyGateModal(gate);
    expect(dialog).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '고친 내용 저장' })).toBeEnabled());
  });

  it('서버 오류는 폼 안에 그대로 알린다', async () => {
    start(game({ currentOfficialRevisionId: 'rev-1' }), OFFICIAL(), `${GAME_URL}/corrections`, () => reject(500, 'INTERNAL_ERROR', SERVER_BUSY));
    renderPanel(<GameResultCorrectionPanel gameId="game-1" />);

    const dialog = await submitCorrection();

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(SERVER_BUSY);
  });
});

describe('결과 고치기 패널 — 무효화가 막힐 때', () => {
  async function submitVoid() {
    await userEvent.click(await screen.findByRole('button', { name: '무효화' }));
    const dialog = await screen.findByRole('dialog', { name: '결과를 무효화할까요?' });
    await userEvent.type(within(dialog).getByLabelText('무효화 사유'), '중복 경기로 확인');
    await userEvent.type(within(dialog).getByLabelText('확인 문구: 결과 무효'), '결과 무효');
    await userEvent.click(within(dialog).getByRole('button', { name: '무효화' }));
    return dialog;
  }

  it.each(GATES)('$code: 창에는 오류 없이 안내 창만 뜨고 무효화 창은 그대로 열려 있다', async (gate) => {
    start(game({ currentOfficialRevisionId: 'rev-1' }), OFFICIAL(), `${REVISION_URL}/void`, () => reject(403, gate.code, gate.message, gate.details));
    renderPanel(<GameResultCorrectionPanel gameId="game-1" />);

    const dialog = await submitVoid();

    await expectOnlyGateModal(gate);
    expect(dialog).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '무효화' })).toBeEnabled());
  });

  it('서버 오류는 무효화 창 안에 그대로 알린다', async () => {
    start(game({ currentOfficialRevisionId: 'rev-1' }), OFFICIAL(), `${REVISION_URL}/void`, () => reject(500, 'INTERNAL_ERROR', SERVER_BUSY));
    renderPanel(<GameResultCorrectionPanel gameId="game-1" />);

    const dialog = await submitVoid();

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(SERVER_BUSY);
  });
});

describe('결과 고치기 패널 — 대기 중 초안 수정·취소', () => {
  const withDraft = () => [
    revision('rev-1', 'OFFICIAL', { score: { home: 1, away: 0 } }),
    revision('rev-2', 'DRAFT', {
      supersedesId: 'rev-1',
      reason: '득점 누락 정정',
      score: { home: 2, away: 0 },
    }),
  ];

  it('대기 중인 정정 초안이 있으면 "초안 수정"으로 초안 값을 불러와 수정하고, "초안 취소"로 접을 수 있다', async () => {
    start(game({ currentOfficialRevisionId: 'rev-1' }), withDraft(), `${GAME_URL}/corrections`, () => ok({}));
    renderPanel(<GameResultCorrectionPanel gameId="game-1" />);

    expect(await screen.findByText('고친 결과가 확정을 기다려요')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '초안 수정' }));
    const editDialog = await screen.findByRole('dialog', { name: '정정 초안을 수정할까요?' });
    expect(within(editDialog).getByLabelText('홈 점수')).toHaveValue(2);
    await userEvent.click(within(editDialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '정정 초안을 수정할까요?' })).toBeNull());

    await userEvent.click(screen.getByRole('button', { name: '초안 취소' }));
    const cancelConfirm = await screen.findByRole('dialog', { name: '정정 초안을 취소할까요?' });
    await userEvent.click(within(cancelConfirm).getByRole('button', { name: '초안 취소' }));
    await waitFor(() => expect(screen.queryByText('고친 결과가 확정을 기다려요')).toBeNull());
    expect(screen.getByRole('button', { name: '결과 고치기' })).toBeInTheDocument();
  });
});
