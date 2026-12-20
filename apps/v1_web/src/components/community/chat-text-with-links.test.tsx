import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { toChatShareCardModel } from '@/lib/chat-share-card';
import { chatShareCardFixture } from '@/test/msw/chat-share-cards';
import { ChatTextWithLinks } from './chat-text-with-links';
import { ChatRoomPageView } from './community-page';
import type { ChatListViewModel, ChatRoomViewModel } from './community.types';

vi.mock('next/navigation', () => ({
  usePathname: () => '/chat',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

const ID = '9a190000-0000-4000-8000-0000000000d1';
const OWN = window.location.origin;

describe('ChatTextWithLinks', () => {
  it('앱 안 주소는 target 없는 링크이고, 이름은 보낸 사람이 쓴 글이다', () => {
    render(<p><ChatTextWithLinks text={`이 경기 ${OWN}/matches/${ID}?from=chat 어때요`} /></p>);

    const link = screen.getByRole('link', { name: `${OWN}/matches/${ID}?from=chat` });
    expect(link).toHaveAttribute('href', `/matches/${ID}?from=chat`);
    expect(link).not.toHaveAttribute('target');
    expect(link).not.toHaveAttribute('rel');
  });

  it('밖으로 나가는 주소는 새 창 링크이고 opener·referrer 를 넘기지 않으며 검색 신호를 주지 않는다', () => {
    render(<p><ChatTextWithLinks text="https://example.com/a?b=1" /></p>);

    const link = screen.getByRole('link', { name: 'https://example.com/a?b=1' });
    expect(link).toHaveAttribute('href', 'https://example.com/a?b=1');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')?.split(' ').sort()).toEqual(['nofollow', 'noopener', 'noreferrer', 'ugc']);
  });

  it('스킴 없는 teameet.co.kr 주소도 링크이고, 다른 환경이면 https 로 밖에 나간다', () => {
    render(<p><ChatTextWithLinks text="alpha.teameet.co.kr/matches/1 에서 봐요" /></p>);

    const link = screen.getByRole('link', { name: 'alpha.teameet.co.kr/matches/1' });
    expect(link).toHaveAttribute('href', 'https://alpha.teameet.co.kr/matches/1');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('한글 조사·문장부호는 링크 밖에 있고, 글 전체는 쓴 그대로 읽힌다', () => {
    const text = `${OWN}/teams/${ID}에서 만나요. https://example.com/a)!\n끝`;
    const { container } = render(<p><ChatTextWithLinks text={text} /></p>);

    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([`${OWN}/teams/${ID}`, 'https://example.com/a']);
    expect(container.textContent).toBe(text);
  });

  it('http(s) 가 아닌 주소와 우리 쪽 API·로그인 주소는 링크가 되지 않는다', () => {
    const text = `javascript:alert(1) data:text/html,x ${OWN}/api/v1/auth/logout ${OWN}/login mailto:a@b.co`;
    const { container } = render(<p><ChatTextWithLinks text={text} /></p>);

    expect(screen.queryAllByRole('link')).toEqual([]);
    expect(container.textContent).toBe(text);
  });

  it('글 속 HTML 은 글자 그대로 보이고 요소가 되지 않는다', () => {
    const text = '<img src=x onerror=alert(1)> <script>alert(2)</script> https://example.com/<b>';
    const { container } = render(<p><ChatTextWithLinks text={text} /></p>);

    expect(container.querySelector('img, script, b')).toBeNull();
    expect(container.textContent).toBe(text);
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://example.com/');
  });
});

describe('채팅 말풍선 속 주소', () => {
  const emptyList: ChatListViewModel = { categories: [{ label: '전체', active: true }], pinnedRooms: [], rooms: [], status: 'ready', emptyHref: '/matches' };
  const room: ChatRoomViewModel = { title: '테스트 방', context: { title: '연습 경기', sub: '7월 26일', href: '/matches/m-1', typeLabel: '개인매치', linkLabel: '매치 상세 보기' }, messages: [], status: 'ready' };
  const NOW = new Date('2026-12-21T03:00:00.000Z');
  const renderMessages = (messages: ChatRoomViewModel['messages']) => render(
    <QueryClientProvider client={new QueryClient()}><ChatRoomPageView listModel={emptyList} model={{ ...room, messages }} roomId="room-1" /></QueryClientProvider>,
  );

  it('받은 글과 내 글 모두 글 속 주소가 링크이고, 말풍선 모양은 그대로다', () => {
    const { container } = renderMessages([
      { id: 'a', who: 'other', senderId: 'u2', label: '서연', body: '여기요 https://example.com/other', sentAt: '2026-10-01T01:00:00Z' },
      { id: 'b', who: 'me', senderId: 'u1', label: '나', body: `내 글 ${OWN}/teams/${ID}`, sentAt: '2026-10-01T01:01:00Z' },
    ]);

    const other = container.querySelector('.tm-chat-bubble-other') as HTMLElement;
    const mine = container.querySelector('.tm-chat-bubble-me') as HTMLElement;
    expect(other.querySelector('a.tm-chat-link')).toHaveAttribute('href', 'https://example.com/other');
    expect(mine.querySelector('a.tm-chat-link')).toHaveAttribute('href', `/teams/${ID}`);
    expect(other).toHaveTextContent('여기요 https://example.com/other');
    expect(mine).toHaveTextContent(`내 글 ${OWN}/teams/${ID}`);
  });

  it('주소가 카드가 된 글도 글 말풍선 속 주소는 링크로 남는다', () => {
    const { container } = renderMessages([{
      id: 'l1', who: 'other', senderId: 'u2', label: '서연', body: `우리 팀이에요 ${OWN}/invite/x 와요`, sentAt: '2026-10-01T01:00:00Z',
      share: toChatShareCardModel(chatShareCardFixture('team_invite', 'open', { title: '강남 FC' }), NOW),
    }]);

    const textBubble = container.querySelector('.tm-chat-bubble-stack')?.children[0] as HTMLElement;
    expect(textBubble.querySelector('a.tm-chat-link')).toHaveAttribute('href', '/invite/x');
  });
});
