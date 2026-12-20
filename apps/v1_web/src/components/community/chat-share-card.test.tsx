import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { toChatShareCardModel } from '@/lib/chat-share-card';
import { chatShareCardFixture, chatShareRoomSnapshot, unavailableChatShareCardFixture } from '@/test/msw/chat-share-cards';
import type { V1ChatShareCard } from '@/types/api';
import { ChatShareCard } from './chat-share-card';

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
