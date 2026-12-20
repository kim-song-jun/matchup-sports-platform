import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { toChatShareCardModel } from '@/lib/chat-share-card';
import { chatShareCardFixture, chatShareRoomSnapshot, chatShareRsvpFixture, unavailableChatShareCardFixture } from '@/test/msw/chat-share-cards';
import type { V1ChatShareCard } from '@/types/api';
import { ChatShareCard } from './chat-share-card';
import type { ChatShareRsvpAnswer } from './use-chat-share-rsvp';

const NOW = new Date('2026-12-21T03:00:00.000Z');

function renderCard(card: V1ChatShareCard, compact = false) {
  return render(<ChatShareCard model={toChatShareCardModel(card, NOW)} compact={compact} />);
}

describe('ChatShareCard — 펼친 카드', () => {
  it('카드 이름은 제목이고, 카드 전체를 덮는 링크는 하나이며 이름이 "버튼 말 + 제목"이다', () => {
    renderCard(chatShareCardFixture('match', 'open'));

    const card = screen.getByRole('article', { name: '일요 아침 풋살 한 판' });
    const links = within(card).getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName('신청하러 가기, 일요 아침 풋살 한 판');
    expect(links[0]).toHaveAttribute('href', '/matches/match-1');
  });

  it('상태는 색만이 아니라 글자로도 보이고, 인원·마감·관계도 글자다', () => {
    renderCard(chatShareCardFixture('match', 'closing_soon', { viewer: { code: 'participant' }, live: { deadlineAt: '2026-12-22T14:59:59.000Z' } }));

    expect(screen.getByText('마감 임박')).toBeInTheDocument();
    expect(screen.getByText('참가 중')).toBeInTheDocument();
    expect(screen.getByText('신청 마감 D-1')).toBeInTheDocument();
    expect(screen.getByText('6/10명 참가')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAccessibleName('자세히 보기, 일요 아침 풋살 한 판');
  });

  it('와이드 사진은 자리를 먼저 잡는 이미지로 그리고, 안 열리면 종목 아이콘 머리로 바꾼다', () => {
    const { container } = renderCard(chatShareCardFixture('match', 'open'));

    const photo = container.querySelector('img.tm-chat-share-card-media');
    expect(photo).not.toBeNull();
    expect(container.querySelector('.tm-chat-share-tile-head')).toBeNull();

    fireEvent.error(photo as Element);

    expect(container.querySelector('img.tm-chat-share-card-media')).toBeNull();
    expect(container.querySelector('.tm-chat-share-tile-head')).not.toBeNull();
    expect(screen.getByRole('article', { name: '일요 아침 풋살 한 판' })).toBeInTheDocument();
  });

  it('사진이 없으면 종목 아이콘 머리(스크린리더에는 숨김), 아바타형은 사진 칸 없이 작은 로고 머리', () => {
    const glyph = renderCard(chatShareCardFixture('team_match', 'open'));
    expect(glyph.container.querySelector('.tm-chat-share-tile-head')).toHaveAttribute('aria-hidden', 'true');
    expect(glyph.container.querySelector('img')).toBeNull();
    glyph.unmount();

    const avatar = renderCard(chatShareCardFixture('team', 'open'));
    expect(avatar.container.querySelector('img.tm-chat-share-card-media')).toBeNull();
    expect(avatar.container.querySelector('.tm-chat-share-tile-head')).toBeNull();
    expect(avatar.container.querySelector('.tm-chat-share-card-head img')).not.toBeNull();
  });

  it('모집 조건 칩과 한마디 인용을 보여 준다', () => {
    renderCard(chatShareCardFixture('team', 'open'));

    const tags = screen.getByRole('list', { name: '모집 조건' });
    expect(within(tags).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['골키퍼', '수비수', '20대', '30대']);
    expect(screen.getByText('“주말 저녁에 같이 뛰실 분 환영해요”')).toBeInTheDocument();
  });

  it('live 가 없는 스냅숏은 상태·관계 없이 제목과 중립 버튼만 있다', () => {
    renderCard(chatShareRoomSnapshot(chatShareCardFixture('match', 'open', { viewer: { code: 'host' } })));

    expect(screen.getByRole('link')).toHaveAccessibleName('자세히 보기, 일요 아침 풋살 한 판');
    expect(screen.queryByText('모집 중')).not.toBeInTheDocument();
    expect(screen.queryByText('내가 연 매치')).not.toBeInTheDocument();
  });

  it('같은 출처가 아닌 경로는 링크가 되지 않는다', () => {
    renderCard(chatShareCardFixture('match', 'open', { route: 'https://evil.example/m' }));

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: '일요 아침 풋살 한 판' })).toBeInTheDocument();
  });
});

describe('ChatShareCard — 한 줄', () => {
  it.each([
    ['match', 'cancelled', '취소된 매치예요'],
    ['team_match', 'closed', '마감된 팀 매치예요'],
    ['team_schedule', 'expired', '만료된 일정이에요'],
    ['team', 'revoked', '회수된 팀이에요'],
  ] as const)('%s %s 는 카드 대신 "%s" 한 줄이고, 눌러서 대상으로 간다', (kind, state, lead) => {
    const card = chatShareCardFixture(kind, state);
    renderCard(card);

    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    const line = screen.getByRole('link');
    expect(line).toHaveTextContent(lead);
    expect(line).toHaveTextContent(card.title);
    expect(line).toHaveAttribute('href', card.route);
    expect(screen.queryByText(card.place ?? '__none__')).not.toBeInTheDocument();
  });

  it('볼 수 없는 카드는 이름·일시·장소 없이 한 줄이고 종류별 목록으로 간다', () => {
    renderCard(unavailableChatShareCardFixture('team_match'));

    const line = screen.getByRole('link');
    expect(line).toHaveTextContent('볼 수 없는 팀 매치예요');
    expect(line).not.toHaveTextContent('· ');
    expect(line).toHaveAttribute('href', '/team-matches');
  });

  it('방 때문에만 가려진 팀 일정은 그 일정으로 가는 길을 남긴다', () => {
    renderCard(unavailableChatShareCardFixture('team_schedule'));

    expect(screen.getByRole('link')).toHaveAttribute('href', '/teams/team-1/schedules/schedule-1');
    expect(screen.getByRole('link')).toHaveTextContent('볼 수 없는 일정이에요');
  });

  it('갈 곳이 없으면 링크가 아닌 한 줄이다', () => {
    renderCard(chatShareCardFixture('match', 'cancelled', { route: '//evil.example' }));

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('취소된 매치예요')).toBeInTheDocument();
  });
});

describe('ChatShareCard — 연달아 보낸 둘째 카드', () => {
  it('작은 행은 종류·제목·일시와 상태를 한 링크에 담고, 큰 카드의 머리·버튼은 없다', () => {
    const { container } = renderCard(chatShareCardFixture('match', 'open'), true);

    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    const row = screen.getByRole('link');
    expect(row).toHaveAttribute('href', '/matches/match-1');
    expect(row).toHaveTextContent('일요 아침 풋살 한 판');
    expect(row).toHaveTextContent('모집 중');
    expect(container.querySelector('.tm-chat-share-card-link')).toBeNull();
  });

  it('접힌 카드는 연달아 와도 한 줄 그대로다', () => {
    renderCard(chatShareCardFixture('match', 'cancelled'), true);

    expect(screen.getByRole('link')).toHaveTextContent('취소된 매치예요');
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });
});

describe('ChatShareCard — 주소로 만들어진 네 종류', () => {
  it('팀 초대: 팀원이 아니면 가입 신청 버튼, 링크는 초대 경로이고 그 경로 글자는 화면에 찍히지 않는다', () => {
    const { container } = renderCard(chatShareCardFixture('team_invite', 'open'));

    const link = screen.getByRole('link');
    expect(link).toHaveAccessibleName('가입 신청하러 가기, 강남 FC');
    expect(link).toHaveAttribute('href', '/invite/test-token-not-a-real-invite');
    expect(screen.getByText('초대 유효')).toBeInTheDocument();
    expect(screen.getByText('초대 만료 D-3')).toBeInTheDocument();
    expect(container.textContent).not.toContain('test-token');
    expect(container.querySelector('.tm-chat-share-card-head img')).not.toBeNull();
  });

  it('팀 초대: 이미 팀원이면 가입 신청을 권하지 않고 내 팀이라고 말한다', () => {
    renderCard(chatShareCardFixture('team_invite', 'open', { viewer: { code: 'team_member' } }));

    expect(screen.getByRole('link')).toHaveAccessibleName('자세히 보기, 강남 FC');
    expect(screen.getByText('내 팀')).toBeInTheDocument();
  });

  it.each(['expired', 'revoked'] as const)('팀 초대가 %s 면 링크 없는 한 줄이고 초대 경로가 어디에도 남지 않는다', (state) => {
    const { container } = renderCard(chatShareCardFixture('team_invite', state, { route: '/teams' }));

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(container.textContent).toContain('팀 초대예요');
    expect(container.innerHTML).not.toContain('/invite/');
  });

  it('대회·리그: 참가 팀 수와 접수 마감을 글자로, 버튼은 참가 신청', () => {
    renderCard(chatShareCardFixture('tournament', 'open'));

    expect(screen.getByRole('link')).toHaveAccessibleName('참가 신청하러 가기, 제3회 팀밋컵 풋살 대회');
    expect(screen.getByText('접수 중')).toBeInTheDocument();
    expect(screen.getByText('6/12팀 참가')).toBeInTheDocument();
    expect(screen.getByText('접수 마감 D-9')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: '제3회 팀밋컵 풋살 대회' }).querySelector('img.tm-chat-share-card-media')).not.toBeNull();
  });

  it('경기: 공식 결과는 맨 위 글자 줄이고, 진행 중이면 진행 중 칩만 있고 점수 줄은 없다', () => {
    const ended = renderCard(chatShareCardFixture('fixture', 'ended', { live: { score: { home: 2, away: 1 } } }));
    expect(screen.getByText('결과 2 : 1')).toBeInTheDocument();
    expect(screen.getByText('종료')).toBeInTheDocument();
    expect(screen.getByText('제3회 팀밋컵 풋살 대회')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAccessibleName('경기 보기, 강남 FC vs 송파 유나이티드');
    // No photo: the sport glyph head, like a team match.
    expect(ended.container.querySelector('.tm-chat-share-tile-head')).toHaveAttribute('aria-hidden', 'true');
    ended.unmount();

    // The server sends no score while a fixture is live.
    renderCard(chatShareCardFixture('fixture', 'live'));
    expect(screen.getByText('진행 중')).toBeInTheDocument();
    expect(screen.queryByText(/^결과 /)).not.toBeInTheDocument();
  });

  it('경기: 결과를 감춘 경기는 결과 줄 없이 그려진다', () => {
    renderCard(chatShareCardFixture('fixture', 'ended'));

    expect(screen.queryByText(/^결과 /)).not.toBeInTheDocument();
  });

  it('선수 카드: 공유한 날의 기록과 그 사실을 말하고, 사진이 없어도 종목 아이콘이 아니라 사람 아바타다', () => {
    const withPhoto = renderCard(chatShareCardFixture('player_card', 'open'));
    expect(screen.getByRole('link')).toHaveAccessibleName('카드 보기, 민수');
    expect(screen.getByText('종합 78 · 실버 · 출전 12경기')).toBeInTheDocument();
    expect(screen.getByText('공유할 때의 기록이에요')).toBeInTheDocument();
    expect(withPhoto.container.querySelector('.tm-chat-share-card-head img')).not.toBeNull();
    expect(withPhoto.container.querySelector('.tm-chat-share-tile-head')).toBeNull();
    withPhoto.unmount();

    const noPhoto = renderCard(chatShareCardFixture('player_card', 'open', { image: null }));
    expect(noPhoto.container.querySelector('.tm-chat-share-tile-head')).toBeNull();
    expect(noPhoto.container.querySelector('.tm-chat-share-card-head svg')).not.toBeNull();
  });

  it('숨긴 선수 카드는 링크 없는 한 줄이다 — 서버가 준 /home 은 갈 곳이 아니다', () => {
    renderCard(unavailableChatShareCardFixture('player_card'));

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('볼 수 없는 선수 카드예요')).toBeInTheDocument();
  });

  it('볼 수 없는 대회·경기는 한 줄이고 대회 목록으로 간다', () => {
    renderCard(unavailableChatShareCardFixture('fixture'));

    expect(screen.getByRole('link')).toHaveAttribute('href', '/tournaments');
    expect(screen.getByRole('link')).toHaveTextContent('볼 수 없는 경기예요');
  });

  it('연달아 보낸 선수 카드의 작은 행도 사람 아바타와 기록 요약을 가진다', () => {
    const { container } = renderCard(chatShareCardFixture('player_card', 'open'), true);

    const row = screen.getByRole('link');
    expect(row).toHaveAttribute('href', '/users/user-1/card');
    expect(row).toHaveTextContent('민수');
    expect(row).toHaveTextContent('종합 78 · 실버 · 출전 12경기');
    expect(container.querySelector('.tm-chat-share-thumb img')).not.toBeNull();
  });
});

describe('ChatShareCard — 팀 방 참석 응답', () => {
  const schedule = (rsvp: ReturnType<typeof chatShareRsvpFixture> | null, state: 'scheduled' | 'ended' | 'cancelled' = 'scheduled') =>
    chatShareCardFixture('team_schedule', state, { rsvp });
  const renderRsvp = (card: V1ChatShareCard, onAnswer?: ChatShareRsvpAnswer, compact = false) =>
    render(<ChatShareCard model={toChatShareCardModel(card, NOW)} compact={compact} onAnswer={onAnswer} />);
  const choice = (name: string) => screen.getByRole('button', { name });

  it('세 버튼이 한 묶음으로 보이고, 고른 것만 눌려 있으며 체크가 글자와 함께 붙는다', () => {
    renderRsvp(schedule(chatShareRsvpFixture({ response: { status: 'MAYBE', version: 2, waitlistPosition: null } })), vi.fn());

    const group = screen.getByRole('group', { name: '토요 정기 훈련 참석 응답' });
    expect(within(group).getAllByRole('button').map((button) => button.textContent)).toEqual(['참석', '미정', '불참']);
    expect(choice('참석')).toHaveAttribute('aria-pressed', 'false');
    expect(choice('미정')).toHaveAttribute('aria-pressed', 'true');
    expect(choice('불참')).toHaveAttribute('aria-pressed', 'false');
    // Not colour alone: only the chosen one carries the check mark.
    expect(choice('미정').querySelector('svg')).not.toBeNull();
    expect(choice('참석').querySelector('svg')).toBeNull();
    expect(screen.getByText('내 응답: 미정')).toBeInTheDocument();
    expect(group).toHaveAccessibleDescription('내 응답: 미정');
  });

  it('아직 답하지 않았으면 아무것도 눌려 있지 않고 일정 보기 링크는 그대로 하나다', () => {
    renderRsvp(schedule(chatShareRsvpFixture()), vi.fn());

    for (const name of ['참석', '미정', '불참']) expect(choice(name)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('내 응답: 아직 안 했어요')).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link')).toHaveAccessibleName('일정 보기, 토요 정기 훈련');
  });

  it('버튼을 누르면 카드의 버전과 함께 답이 나가고, 이미 고른 버튼을 다시 누르면 아무것도 보내지 않는다', async () => {
    const onAnswer = vi.fn<ChatShareRsvpAnswer>().mockResolvedValue(null);
    renderRsvp(schedule(chatShareRsvpFixture({ response: { status: 'GOING', version: 4, waitlistPosition: null } })), onAnswer);

    fireEvent.click(choice('참석'));
    expect(onAnswer).not.toHaveBeenCalled();

    fireEvent.click(choice('불참'));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(1));
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'team-1', scheduleId: 'schedule-1', version: 4 }), 'NOT_GOING');
  });

  it('보내는 동안 누른 버튼에 돌아가는 표시와 안내가 보이고, 이어서 누른 선택도 그대로 넘어간다', async () => {
    let finish: (message: string | null) => void = () => undefined;
    const run = new Promise<string | null>((resolve) => { finish = resolve; });
    // Taps made meanwhile share the run's result, as the real answer function does.
    const onAnswer = vi.fn<ChatShareRsvpAnswer>(() => run);
    const { container } = renderRsvp(schedule(chatShareRsvpFixture()), onAnswer);

    fireEvent.click(choice('참석'));
    await waitFor(() => expect(choice('참석').querySelector('.tm-spinner')).not.toBeNull());
    expect(screen.getByText('응답을 보내고 있어요')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '토요 정기 훈련 참석 응답' })).toHaveAttribute('aria-busy', 'true');

    fireEvent.click(choice('불참'));
    expect(onAnswer).toHaveBeenCalledTimes(2);
    expect(onAnswer).toHaveBeenLastCalledWith(expect.anything(), 'NOT_GOING');
    // Only the latest tap shows the pending mark.
    await waitFor(() => expect(choice('불참').querySelector('.tm-spinner')).not.toBeNull());
    expect(choice('참석').querySelector('.tm-spinner')).toBeNull();
    expect(container.querySelectorAll('.tm-spinner')).toHaveLength(1);

    finish(null);
    await waitFor(() => expect(container.querySelector('.tm-spinner')).toBeNull());
    expect(screen.getByRole('group', { name: '토요 정기 훈련 참석 응답' })).toHaveAttribute('aria-busy', 'false');
    expect(screen.getByText('내 응답: 아직 안 했어요')).toBeInTheDocument();
  });

  it('이어서 누른 선택이 있으면 그 결과만 알림으로 보인다', async () => {
    let finish: (message: string | null) => void = () => undefined;
    const run = new Promise<string | null>((resolve) => { finish = resolve; });
    const onAnswer = vi.fn<ChatShareRsvpAnswer>(() => run);
    renderRsvp(schedule(chatShareRsvpFixture()), onAnswer);

    fireEvent.click(choice('참석'));
    fireEvent.click(choice('불참'));
    finish('이미 마감됐어요');

    expect(await screen.findByRole('alert')).toHaveTextContent('이미 마감됐어요');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('먼저 누른 답의 늦은 결과가 나중에 누른 선택의 표시를 덮지 않는다', async () => {
    const settle: Array<(message: string | null) => void> = [];
    const onAnswer = vi.fn<ChatShareRsvpAnswer>(() => new Promise((resolve) => { settle.push(resolve); }));
    const { container } = renderRsvp(schedule(chatShareRsvpFixture()), onAnswer);

    fireEvent.click(choice('참석'));
    fireEvent.click(choice('불참'));
    await waitFor(() => expect(settle).toHaveLength(2));
    await act(async () => { settle[0]('옛 실패'); });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(choice('불참').querySelector('.tm-spinner')).not.toBeNull();
    expect(container.querySelectorAll('.tm-spinner')).toHaveLength(1);

    settle[1](null);
    await waitFor(() => expect(container.querySelector('.tm-spinner')).toBeNull());
  });

  it('실패 이유는 카드 안에 알림으로 뜨고, 다음에 누르면 사라진다', async () => {
    const onAnswer = vi.fn<ChatShareRsvpAnswer>().mockResolvedValueOnce('응답 마감 시간이 지나 답할 수 없어요').mockResolvedValueOnce(null);
    renderRsvp(schedule(chatShareRsvpFixture()), onAnswer);

    fireEvent.click(choice('참석'));
    expect(await screen.findByRole('alert')).toHaveTextContent('응답 마감 시간이 지나 답할 수 없어요');

    fireEvent.click(choice('불참'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('마감이 지난 일정은 버튼 없이 내 응답과 마감 안내만 보인다', () => {
    renderRsvp(schedule(chatShareRsvpFixture({ open: false, response: { status: 'GOING', version: 1, waitlistPosition: null } })), vi.fn());

    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('내 응답: 참석 · 응답이 마감됐어요')).toBeInTheDocument();
  });

  it('답을 보낼 곳이 없는 자리(onAnswer 없음)에서는 버튼을 그리지 않고 내 응답만 보인다', () => {
    renderRsvp(schedule(chatShareRsvpFixture({ response: { status: 'NOT_GOING', version: 1, waitlistPosition: null } })));

    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('내 응답: 불참')).toBeInTheDocument();
  });

  it.each([
    ['응답 칸이 없는 카드(팀 방이 아니거나 팀원이 아님)', schedule(null), false],
    ['이어 보낸 둘째 카드의 작은 행', schedule(chatShareRsvpFixture()), true],
    ['취소된 일정의 한 줄', schedule(chatShareRsvpFixture({ open: false }), 'cancelled'), false],
  ] as const)('%s: 버튼도 응답 줄도 없고 일정 보기만 남는다', (_name, card, compact) => {
    renderRsvp(card, vi.fn(), compact);

    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/내 응답|응답하지 않았어요/)).toBeNull();
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
});
