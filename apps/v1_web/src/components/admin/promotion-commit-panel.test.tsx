import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PromotionCommitPanel } from './promotion-commit-panel';
import type { V1PromotionPreviewResponse } from '@/types/league-series';

function entry(teamId: string, teamName: string, tier: number, position: number, computedKind: 'promoted' | 'relegated' | 'stayed') {
  // 순위 근거 필드(감사 H-5)는 이 컴포넌트 테스트가 검증하는 대상이 아니라 위치만
  // 반영한 임의값이다 — 값 자체의 정확성은 백엔드(league-promotion.spec.ts)가 검증한다.
  const played = 10;
  const points = (10 - position) * 2;
  return {
    teamId,
    teamName,
    tier,
    position,
    computedKind,
    toTier: computedKind === 'promoted' ? tier - 1 : computedKind === 'relegated' ? tier + 1 : tier,
    toTierLabel: `${computedKind === 'promoted' ? tier - 1 : computedKind === 'relegated' ? tier + 1 : tier}부`,
    points,
    played,
    wins: Math.floor(points / 3),
    draws: points % 3,
    losses: played - Math.floor(points / 3) - (points % 3),
    goalsFor: played,
    goalsAgainst: position,
    goalDifference: played - position,
  } as const;
}

const PREVIEW: V1PromotionPreviewResponse = {
  seriesId: 'series-1',
  seasonNo: 1,
  rule: { mode: 'ratio', ratio: 0.2, rounding: 'ceil', minSlots: 1 },
  ruleFingerprint: 'a'.repeat(64),
  alreadyDecided: false,
  warnings: [],
  tiers: [
    {
      tier: 1,
      tierLabel: '1부',
      leagueId: 'league-1',
      teamCount: 4,
      promoteCount: 0,
      relegateCount: 1,
      skippedByMajorityGuard: false,
      nextSeasonTeamCount: 4,
      tieBreakGroups: [],
      entries: [
        entry('t1', '알파', 1, 1, 'stayed'),
        entry('t2', '브라보', 1, 2, 'stayed'),
        entry('t3', '찰리', 1, 3, 'stayed'),
        entry('t4', '델타', 1, 4, 'relegated'),
      ],
    },
    {
      tier: 2,
      tierLabel: '2부',
      leagueId: 'league-2',
      teamCount: 4,
      promoteCount: 1,
      relegateCount: 0,
      skippedByMajorityGuard: false,
      nextSeasonTeamCount: 4,
      tieBreakGroups: [],
      entries: [
        entry('t5', '에코', 2, 1, 'promoted'),
        entry('t6', '폭스', 2, 2, 'stayed'),
        entry('t7', '골프', 2, 3, 'stayed'),
        entry('t8', '호텔', 2, 4, 'stayed'),
      ],
    },
  ],
};

function tierSection(label: string) {
  return screen.getByRole('heading', { name: label }).closest('section') as HTMLElement;
}

describe('PromotionCommitPanel', () => {
  it('규칙 계산 결과를 티어별로 보여준다', () => {
    render(<PromotionCommitPanel preview={PREVIEW} submitting={false} onCommit={vi.fn()} />);
    const tier1 = tierSection('1부');
    expect(within(tier1).getByText('델타')).toBeInTheDocument();
    expect(within(tier1).getByText(/지금 4팀 · 다음 시즌 예상/)).toBeInTheDocument();
  });

  it('팀을 불참으로 바꾸면 다음 시즌 예상 팀 수가 즉시 줄어든다', async () => {
    const user = userEvent.setup();
    render(<PromotionCommitPanel preview={PREVIEW} submitting={false} onCommit={vi.fn()} />);

    // 1부는 4팀 중 1팀 강등 + 2부에서 1팀 승격 = 그대로 4팀
    expect(within(tierSection('1부')).getByText('4팀')).toBeInTheDocument();

    // 승격 예정이던 2부 1위 '에코'가 다음 시즌에 참가하지 않는다면 1부는 3팀이 되어야 한다.
    await user.selectOptions(screen.getByLabelText('에코 승강 결정'), 'withdrawn');

    expect(within(tierSection('1부')).getByText('3팀')).toBeInTheDocument();
  });

  it('규칙과 다르게 정하면 원래 계산값을 함께 보여준다', async () => {
    const user = userEvent.setup();
    render(<PromotionCommitPanel preview={PREVIEW} submitting={false} onCommit={vi.fn()} />);

    await user.selectOptions(screen.getByLabelText('델타 승강 결정'), 'stayed');

    expect(screen.getByText('규칙은 강등')).toBeInTheDocument();
    expect(screen.getByText(/규칙과 다르게 정한 팀 1개/)).toBeInTheDocument();
  });

  it('최종 승인 시 모든 팀의 결정을 빠짐없이 보낸다', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<PromotionCommitPanel preview={PREVIEW} submitting={false} onCommit={onCommit} />);

    await user.selectOptions(screen.getByLabelText('델타 승강 결정'), 'withdrawn');
    await user.type(screen.getByLabelText('델타 수정 사유'), '다음 시즌 불참 통보');
    await user.click(screen.getByRole('button', { name: '승강 최종 승인' }));
    expect(onCommit).not.toHaveBeenCalled();

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('2시즌 승강을 최종 승인할까요?');
    expect(dialog).toHaveTextContent('승격 1 · 강등 0 · 불참 1 · 규칙 수정 1건');
    await user.click(within(dialog).getByRole('button', { name: '최종 승인' }));

    const entries = onCommit.mock.calls[0][0];
    // 서버가 "빠진 팀"을 422 로 막으므로 8팀 전부가 실려야 한다.
    expect(entries).toHaveLength(8);
    // 사유는 어드민이 적은 그대로 실린다 — 고정 문자열이면 감사 로그를 열어도
    // "왜 규칙과 다르게 정했는지"를 알 수 없다.
    expect(entries.find((e: { teamId: string }) => e.teamId === 't4')).toMatchObject({
      kind: 'withdrawn',
      fromTier: 1,
      overrideNote: '다음 시즌 불참 통보',
    });
    // 수정하지 않은 팀에는 사유를 붙이지 않는다.
    expect(entries.find((e: { teamId: string }) => e.teamId === 't1')).not.toHaveProperty('overrideNote');
  });

  it('확인 창에서 취소를 누르면 승강을 확정하지 않는다', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<PromotionCommitPanel preview={PREVIEW} submitting={false} onCommit={onCommit} />);

    await user.click(screen.getByRole('button', { name: '승강 최종 승인' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('승격 1 · 강등 1 · 불참 0 · 규칙 수정 0건');
    await user.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('1부에서는 승격을, 최하위부에서는 강등을 선택지에서 제외한다', () => {
    render(<PromotionCommitPanel preview={PREVIEW} submitting={false} onCommit={vi.fn()} />);

    const tier1Select = screen.getByLabelText('알파 승강 결정');
    expect(within(tier1Select).queryByRole('option', { name: '승격' })).not.toBeInTheDocument();
    expect(within(tier1Select).getByRole('option', { name: '강등' })).toBeInTheDocument();

    const tier2Select = screen.getByLabelText('호텔 승강 결정');
    expect(within(tier2Select).queryByRole('option', { name: '강등' })).not.toBeInTheDocument();
    expect(within(tier2Select).getByRole('option', { name: '승격' })).toBeInTheDocument();
  });

  it('규칙과 다르게 정한 팀에만 사유 입력란이 열린다', async () => {
    const user = userEvent.setup();
    render(<PromotionCommitPanel preview={PREVIEW} submitting={false} onCommit={vi.fn()} />);

    expect(screen.queryByLabelText('델타 수정 사유')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('델타 승강 결정'), 'withdrawn');
    expect(screen.getByLabelText('델타 수정 사유')).toBeInTheDocument();
  });

  it('1부 승격 같은 갈 곳 없는 계산 결과가 있으면 최종 승인이 막히고 팀 수에 새지 않는다', () => {
    const invalidPreview: V1PromotionPreviewResponse = {
      ...PREVIEW,
      tiers: PREVIEW.tiers.map((tier) =>
        tier.tier === 1
          ? {
              ...tier,
              entries: tier.entries.map((item) =>
                item.teamId === 't1' ? { ...item, computedKind: 'promoted' as const } : item,
              ),
            }
          : tier,
      ),
    };
    render(<PromotionCommitPanel preview={invalidPreview} submitting={false} onCommit={vi.fn()} />);

    expect(screen.getByText(/갈 곳이 없는 결정이 1개 있어요/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '승강 최종 승인' })).toBeDisabled();
    // 1부 1위가 승격(→ 0부)으로 잡히면 존재하지 않는 티어로 카운트가 빠져 1부는 3팀이 된다.
    expect(within(tierSection('1부')).getByText('3팀')).toBeInTheDocument();
    // 2부는 영향을 받지 않는다.
    expect(within(tierSection('2부')).getByText('4팀')).toBeInTheDocument();
  });

  it('승점과 득실차를 항상 보여준다 (감사 H-5)', () => {
    render(<PromotionCommitPanel preview={PREVIEW} submitting={false} onCommit={vi.fn()} />);
    const tier1 = tierSection('1부');
    // 델타(4위): points=(10-4)*2=12, goalDifference=10-4=6 — entry() 헬퍼의 계산 그대로.
    expect(within(tier1).getByText('12점')).toBeInTheDocument();
    expect(within(tier1).getByText('득실차 +6')).toBeInTheDocument();
  });

  it('tie-break 로 갈린 팀에만 임의 배정 경고가 붙는다 (감사 H-4)', () => {
    const tied: V1PromotionPreviewResponse = {
      ...PREVIEW,
      tiers: PREVIEW.tiers.map((tier) =>
        tier.tier === 1
          ? { ...tier, tieBreakGroups: [{ teamIds: ['t3', 't4'], teamNames: ['찰리', '델타'] }] }
          : tier,
      ),
    };
    render(<PromotionCommitPanel preview={tied} submitting={false} onCommit={vi.fn()} />);

    const deltaRow = screen.getByText('델타').closest('li') as HTMLElement;
    expect(within(deltaRow).getByText(/모든 기준이 같아 임의로 순위가 갈렸어요/)).toBeInTheDocument();

    const alphaRow = screen.getByText('알파').closest('li') as HTMLElement;
    expect(within(alphaRow).queryByText(/모든 기준이 같아 임의로 순위가 갈렸어요/)).not.toBeInTheDocument();
  });

  it('tieBreakGroups 가 빈 배열이면 경고가 하나도 늘어나지 않는다', () => {
    render(<PromotionCommitPanel preview={PREVIEW} submitting={false} onCommit={vi.fn()} />);
    expect(screen.queryByText(/모든 기준이 같아 임의로 순위가 갈렸어요/)).not.toBeInTheDocument();
  });

  it('과반 가드 경고를 그대로 노출한다', () => {
    const guarded: V1PromotionPreviewResponse = {
      ...PREVIEW,
      warnings: [{ tier: 2, code: 'MAJORITY_GUARD_SKIPPED', message: '2부는 팀이 3개뿐이라 승강을 건너뛰었어요.' }],
    };
    render(<PromotionCommitPanel preview={guarded} submitting={false} onCommit={vi.fn()} />);
    expect(screen.getByText('2부는 팀이 3개뿐이라 승강을 건너뛰었어요.')).toBeInTheDocument();
  });
});
