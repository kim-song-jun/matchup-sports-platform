import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { V1LeagueFixture } from '@/types/league-match';
import { LeagueFixtureSwapControls } from './league-fixture-swap-controls';

const row = (teamMatchId: string, hasOnlyCancelledRecords = false) =>
  ({ teamMatchId, title: teamMatchId, game: { hasOnlyCancelledRecords } }) as unknown as V1LeagueFixture;

function renderControls(firstId: string) {
  render(
    <LeagueFixtureSwapControls
      eligible={[row('reverted', true), row('fresh-a'), row('fresh-b')]}
      firstId={firstId} busy={false} describeFixture={(fixture) => fixture.teamMatchId}
      onFirstChange={vi.fn()} onSwapSides={vi.fn()} onSwapWith={vi.fn()} layout="sheet"
    />,
  );
  return screen.getByRole('combobox', { name: '팀 조합을 맞바꿀 경기' });
}

describe('LeagueFixtureSwapControls — 경기 시작을 취소한 경기', () => {
  it('홈·원정 교환만 열고 다른 경기와의 팀 교환은 막는다', () => {
    expect(renderControls('reverted')).toBeDisabled();
    expect(screen.getByRole('button', { name: '홈·원정 교환' })).toBeEnabled();
  });

  it('다른 경기의 교환 상대 목록에서는 빼고 나머지는 남긴다', () => {
    const partners = [...renderControls('fresh-a').querySelectorAll('option')].map((option) => option.value);
    expect(partners).toEqual(['', 'fresh-b']);
  });
});
