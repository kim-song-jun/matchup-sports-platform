import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LeagueNextActionCard } from './league-next-action-card';
import type { V1LeagueFixture } from '@/types/league-match';

const fixture = { teamMatchId: 'tm-1', title: '1주차', startAt: '2026-11-14T01:00:00.000Z' } as V1LeagueFixture;

describe('LeagueNextActionCard', () => {
  // MD-QA #210: '… 알파 2팀예요' — 팀 이름 끝 받침에 맞춰 이에요/예요를 고른다.
  it('받침 있는 팀 이름 뒤에는 이에요를 붙인다', () => {
    render(<LeagueNextActionCard action={{ kind: 'next', fixture }} leagueId="league-1" matchupLabel="알파 1팀 vs 알파 2팀" />);
    expect(screen.getByText('다음 경기는 알파 1팀 vs 알파 2팀이에요')).toBeInTheDocument();
  });

  it('진행 중인 경기는 「콘솔 열기」 버튼과 한 줄 제목만 두고, 버튼이 말하는 설명 줄은 두지 않는다', () => {
    render(<LeagueNextActionCard action={{ kind: 'live', fixture }} leagueId="league-1" matchupLabel="알파 1팀 vs 알파 2팀" />);
    const card = screen.getByRole('region', { name: '지금 할 일' });
    expect(screen.getByText('알파 1팀 vs 알파 2팀 경기가 진행 중이에요')).toBeInTheDocument();
    expect(card).not.toHaveTextContent('콘솔에서 골·카드를 기록하고');
    expect(card.querySelectorAll('p')).toHaveLength(2);
  });
});
