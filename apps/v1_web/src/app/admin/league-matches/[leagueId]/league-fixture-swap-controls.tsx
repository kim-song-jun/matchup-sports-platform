'use client';

import { AdminButton } from '@/components/admin';
import type { V1LeagueFixture } from '@/types/league-match';

interface LeagueFixtureSwapControlsProps {
  /** 시작 전이고 결과가 없는 경기 — 교환할 수 있는 경기만 들어온다. */
  readonly eligible: readonly V1LeagueFixture[];
  readonly firstId: string;
  readonly busy: boolean;
  readonly describeFixture: (fixture: V1LeagueFixture) => string;
  readonly onFirstChange: (teamMatchId: string) => void;
  readonly onSwapSides: () => void;
  readonly onSwapWith: (other: V1LeagueFixture) => void;
  /** 폰 시트는 한 열, 넓은 폭의 접이식은 두 열. */
  readonly layout: 'sheet' | 'inline';
}

/** 「팀 조합 교환」 본문 — 768px 이상은 `<details>` 안에, 폰은 `SideSheet` 안에 같은 모양으로 놓는다. */
export function LeagueFixtureSwapControls({
  eligible,
  firstId,
  busy,
  describeFixture,
  onFirstChange,
  onSwapSides,
  onSwapWith,
  layout,
}: LeagueFixtureSwapControlsProps) {
  const first = eligible.find((row) => row.teamMatchId === firstId);
  // 경기 시작을 취소한 경기는 홈·원정만 바꿀 수 있다 — 다른 경기와의 팀 교환은 서버가 막는다.
  const sidesOnly = first?.game?.hasOnlyCancelledRecords === true;
  const partners = sidesOnly ? [] : eligible.filter((row) => row !== first && !row.game?.hasOnlyCancelledRecords);
  return (
    <>
      <p className="mb-3 text-[length:var(--font-size-body-sm)]">전체 일정에서 시작 전이고 결과가 없는 경기를 골라 주세요.</p>
      <div className={layout === 'inline' ? 'grid gap-3 sm:grid-cols-2' : 'grid gap-3'}>
        <select aria-label="교환할 경기" className="tm-input min-w-0" value={first?.teamMatchId ?? ''} onChange={(event) => onFirstChange(event.target.value)}>
          <option value="">교환할 경기 선택</option>
          {eligible.map((row) => (
            <option key={row.teamMatchId} value={row.teamMatchId}>{row.title} · {describeFixture(row)}</option>
          ))}
        </select>
        <AdminButton variant="secondary" disabled={!first || busy} onClick={onSwapSides}>홈·원정 교환</AdminButton>
        <select
          aria-label="팀 조합을 맞바꿀 경기"
          className="tm-input min-w-0"
          disabled={!first || busy || sidesOnly}
          value=""
          onChange={(event) => {
            const other = partners.find((row) => row.teamMatchId === event.target.value);
            if (other) onSwapWith(other);
          }}
        >
          <option value="">팀 조합을 맞바꿀 경기 선택</option>
          {partners.map((row) => (
            <option key={row.teamMatchId} value={row.teamMatchId}>{row.title} · {describeFixture(row)}</option>
          ))}
        </select>
      </div>
      {sidesOnly ? (
        <p role="status" className="mt-3 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          시작을 취소한 경기라 홈·원정만 바꿀 수 있어요.
        </p>
      ) : null}
    </>
  );
}
